import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lookupOnPath, platformHome } from "./dep-resolve.js";
import { normalizeNoProxy } from "../proxy/proxy-config.js";
import { redactSecrets } from "../safety-policy.js";
// Shared hand-rolled newline-delimited JSON-RPC 2.0 client for managed-child
// MCP sidecars (open-mcp gateway, gaussdb). Only dist/mcp-server.js may
// import the MCP SDK (esbuild bundles it there), so sidecar children speak
// the wire protocol directly: initialize + notifications/initialized +
// tools/call + tools/list is the full surface the proxies need. A per-call
// timeout rejects the pending entry without killing the child — one slow
// call must not take the server down for the calls after it.
//
// The class is transport-agnostic on purpose: the owning pack supplies the
// spawn command (resolution happens at spawn time per DEPENDENCIES) and the
// per-child scratch-cwd/provisioning policy; this module owns the wire
// framing, the pending-entry correlation, the stdin-pipe lifetime contract,
// and the SIGTERM→SIGKILL stop escalation.
export const HANDSHAKE_TIMEOUT_MS = 20_000;
// A fallback-tier resolution runs `uvx <package>`, and a cold uvx must
// resolve PyPI metadata, download the wheel, and build the environment
// before the server can answer the initialize request — routinely tens of
// seconds. The default handshake window would reject that first call even
// though the download is succeeding; the fallback window covers it. The
// timeout semantics are unchanged: only the pending entry rejects, the
// child stays alive, and the completed download lands in uv's cache — the
// next call handshakes against the warm cache.
export const HANDSHAKE_TIMEOUT_FALLBACK_MS = 120_000;
export const SIDECAR_CALL_TIMEOUT_MS = 60_000;
const STDERR_TAIL_LIMIT = 4096;
const SIGKILL_ESCALATION_MS = 3_000;
const STOP_GRACE_MS = 4_500;
export class JsonRpcChild {
    child;
    nextId = 1;
    pending = new Map();
    // Named lineBuffer, not buffer: the unicorn no-unsafe-buffer-conversion
    // rule pattern-matches `<x>.buffer.slice(...)` as a TypedArray conversion.
    lineBuffer = '';
    stderrTail = '';
    alive = true;
    stats;
    constructor(child, stats = { spawns: 0, lastPid: null }) {
        this.child = child;
        this.stats = stats;
        if (!child.stdout || !child.stderr || !child.stdin)
            throw new Error('sidecar spawned without piped stdio');
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => this.onStdout(chunk));
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk) => {
            this.stderrTail = (this.stderrTail + chunk).slice(-STDERR_TAIL_LIMIT);
        });
        // A write landing in the window between the child's OS-level death and
        // Node's 'exit' delivery EPIPEs asynchronously on this socket; without a
        // listener that error is unhandled and takes down the whole server.
        // Routing it into onExit rejects the in-flight call fast instead.
        child.stdin.on('error', () => this.onExit('sidecar stdin write failed'));
        child.on('exit', () => this.onExit('sidecar process exited'));
        child.on('error', (error) => this.onExit(error.message));
    }
    onStdout(chunk) {
        this.lineBuffer += chunk;
        let newline = this.lineBuffer.indexOf('\n');
        while (newline >= 0) {
            const line = this.lineBuffer.slice(0, newline).trim();
            this.lineBuffer = this.lineBuffer.slice(newline + 1);
            if (line)
                this.onLine(line);
            newline = this.lineBuffer.indexOf('\n');
        }
    }
    onLine(line) {
        let message;
        try {
            message = JSON.parse(line);
        }
        catch {
            return; // non-JSON noise on stdout; the protocol is line-delimited JSON only
        }
        if (typeof message.id !== 'number')
            return; // server notification: nothing subscribed
        const entry = this.pending.get(message.id);
        if (!entry)
            return;
        clearTimeout(entry.timer);
        this.pending.delete(message.id);
        if (message.error)
            entry.reject(new Error(message.error.message || 'sidecar JSON-RPC error'));
        else
            entry.resolve(message.result);
    }
    onExit(reason) {
        if (!this.alive)
            return;
        this.alive = false;
        for (const [, entry] of this.pending) {
            clearTimeout(entry.timer);
            entry.reject(new Error(`${reason}${this.stderrTail ? ` (stderr: ${this.stderrTail})` : ''}`));
        }
        this.pending.clear();
        // The death hook the owning singleton family installed: the
        // current-instance comparison and promise reset clear exactly when the
        // real child exits — a stale child's late exit must not drop a healthy
        // replacement.
        this.onDeath?.();
    }
    // Set by the owning singleton family (createManagedSidecar) after
    // construction.
    onDeath;
    request(method, params, timeoutMs) {
        if (!this.alive) {
            // The caller holds a reference from before the child died; writing
            // would be silently dropped and burn the full timeout.
            return Promise.reject(new Error('sidecar is dead; the next call respawns it'));
        }
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`sidecar ${method} timed out after ${timeoutMs}ms`));
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer });
            this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        });
    }
    notify(method) {
        if (!this.alive)
            return;
        this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
    }
    // SIGTERM → SIGKILL escalation, the hcloud-cli.ts supervision pattern:
    // a child that ignores SIGTERM still dies, and the escalation timer is
    // cleared the moment the exit lands.
    kill() {
        if (!this.alive)
            return;
        this.child.kill('SIGTERM');
        const force = setTimeout(() => this.child.kill('SIGKILL'), SIGKILL_ESCALATION_MS);
        this.child.once('exit', () => clearTimeout(force));
    }
    // kill() plus the bounded wait for the actual exit, so a replacement spawn
    // never overlaps a live old child. The bound sits past kill's 3s SIGKILL
    // escalation; a child still alive after that resolves anyway — the next
    // spawn's handshake failure path would kill its own child, never this one.
    async stop() {
        if (!this.alive)
            return;
        this.kill();
        await new Promise((resolve) => {
            const bound = setTimeout(resolve, STOP_GRACE_MS);
            this.child.once('exit', () => {
                clearTimeout(bound);
                resolve();
            });
        });
    }
    async handshake(clientName, clientVersion, timeoutMs = HANDSHAKE_TIMEOUT_MS) {
        await this.request('initialize', {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: clientName, version: clientVersion },
        }, timeoutMs);
        this.notify('notifications/initialized');
    }
    async call(name, args, timeoutMs = SIDECAR_CALL_TIMEOUT_MS) {
        return this.request('tools/call', { name, arguments: args }, timeoutMs);
    }
}
// The scratch-cwd bookkeeping for per-child mkdtemp working directories:
// every spawn pins its child to a per-child scratch cwd, and each is
// removed when that child closes, plus a process-exit sweep. 'close', not
// 'exit': a failed spawn (a resolvable-but-broken binary, ENOENT/EACCES)
// emits 'error' then 'close' and never 'exit' — an exit-only hook would
// stack one scratch dir per retried call for the process lifetime (the
// 2026-10-09 TMPDIR=$HOME runs made ~23 per suite visible). Registered
// once per importer module so module scope stays side-effect free.
// Removal is best-effort: an artifact the host refuses to delete must
// never fail the server.
export function createScratchCwdBookkeeping(prefix) {
    const scratchCwds = new Set();
    let sweepInstalled = false;
    function removeScratchCwd(dir) {
        scratchCwds.delete(dir);
        try {
            rmSync(dir, { recursive: true, force: true });
        }
        catch {
            // best-effort by design
        }
    }
    return {
        make: () => {
            const dir = mkdtempSync(join(tmpdir(), prefix));
            scratchCwds.add(dir);
            if (!sweepInstalled) {
                sweepInstalled = true;
                process.on('exit', () => {
                    for (const d of scratchCwds)
                        removeScratchCwd(d);
                });
            }
            return dir;
        },
        onChildClose: (child, dir) => child.on('close', () => removeScratchCwd(dir)),
    };
}
// The environment every managed MCP child receives: the inherited env plus
// the pack's extra vars, with NO_PROXY/no_proxy normalized once for all
// children (the Python servers parse the variable themselves; a bracketed
// IPv6 entry breaks them, and per-pack cleaning would leave the packs that
// inherit wholesale uncovered). An absent variable stays absent.
export function managedChildEnv(extra = {}, base = process.env) {
    const env = { ...base, ...extra };
    for (const key of ['NO_PROXY', 'no_proxy']) {
        const raw = env[key];
        if (typeof raw === 'string' && raw.trim())
            env[key] = normalizeNoProxy(raw);
    }
    return env;
}
export function createManagedSidecar(options) {
    const scratch = createScratchCwdBookkeeping(options.prefix);
    const stats = { spawns: 0, lastPid: null };
    let sidecarPromise = null;
    let currentSidecar = null;
    async function spawnSidecar() {
        const server = options.resolveCommand();
        if (!server)
            throw new Error(options.notFoundError);
        const args = options.spawnArgs();
        const scratchCwd = scratch.make();
        // A JS entry (the test fixture's shape, or any script-style install)
        // must run under the current Node, not be exec'd directly: win32
        // CreateProcess only runs PE images and Node reports EFTYPE for the
        // script file, while POSIX merely tolerates it via the shebang.
        // Extension detection only — the real installs are native entry
        // points (pip/pipx/uv shims), never .js.
        const isJsEntry = /\.(?:mjs|cjs|js)$/i.test(server.command);
        const child = spawn(isJsEntry ? process.execPath : server.command, isJsEntry ? [server.command, ...server.argsPrefix, ...args] : [...server.argsPrefix, ...args], {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
            cwd: scratchCwd,
            // Every managed child gets the environment through the one
            // normalizing seam: the Python MCP servers parse NO_PROXY
            // themselves and reject bracket IPv6 entries (`[::1]` arrives as
            // host:port and mangles to `Invalid port ':1]'`). Cleaning here —
            // not per pack — keeps packs that inherit wholesale (open-mcp,
            // gaussdb) and packs that inject extra env (supabase) on the same
            // policy.
            env: managedChildEnv(options.childEnv ? options.childEnv() : {}),
        });
        scratch.onChildClose(child, scratchCwd);
        stats.spawns += 1;
        stats.lastPid = child.pid ?? null;
        const sidecar = new JsonRpcChild(child, stats);
        sidecar.onDeath = () => {
            // Only the current singleton's death clears it: a stale child (a
            // handshake-failure orphan being killed, or a reset victim exiting
            // late) must not drop a healthy replacement.
            if (currentSidecar === sidecar) {
                currentSidecar = null;
                sidecarPromise = null;
            }
        };
        try {
            await sidecar.handshake(options.clientName, '1.0.0', server.fallbackTier ? HANDSHAKE_TIMEOUT_FALLBACK_MS : HANDSHAKE_TIMEOUT_MS);
        }
        catch (error) {
            // A failed handshake must not leak the child: the parent holds its
            // stdin pipe open, so an un-killed orphan stays alive — and pins the
            // event loop — for the process lifetime, once per retry.
            sidecar.kill();
            if (server.fallbackTier && error instanceof Error && /timed out/.test(error.message)) {
                throw new Error(`${error.message}. The uvx fallback may still have been downloading the package on this first use; retry the call (the cache is warm now), or run \`npx huaweicloud-devkit dep install\` for a persistent install that removes the wait.`, { cause: error });
            }
            throw error;
        }
        return sidecar;
    }
    // Error text crosses the boundary with both redactors applied: if the
    // text parses as JSON (validation failures echo the offending input as
    // an object), the key-name walk is stronger than any string pattern; the
    // quoted-key string patterns cover the rest.
    function redactErrorText(text) {
        try {
            return JSON.stringify(redactSecrets(JSON.parse(text)));
        }
        catch {
            return String(redactSecrets(text));
        }
    }
    return {
        open() {
            if (!sidecarPromise) {
                sidecarPromise = spawnSidecar()
                    .then((sidecar) => {
                    currentSidecar = sidecar;
                    return sidecar;
                })
                    .catch((error) => {
                    sidecarPromise = null; // spawn or handshake failed: the next call retries
                    throw error;
                });
            }
            return sidecarPromise;
        },
        async callTool(name, args, opts = {}) {
            try {
                const sidecar = await this.open();
                const raw = (await sidecar.call(name, args, opts.timeoutMs));
                if (raw.isError) {
                    const text = (raw.content || [])
                        .map((part) => part.text || '')
                        .join('\n')
                        .trim();
                    return { ok: false, forwarded: true, tool: name, error: redactErrorText(text) || 'sidecar tool error' };
                }
                if (raw.structuredContent && typeof raw.structuredContent === 'object') {
                    return {
                        ok: true,
                        forwarded: true,
                        tool: name,
                        ...redactSecrets(raw.structuredContent),
                    };
                }
                const text = (raw.content || [])
                    .map((part) => part.text || '')
                    .join('\n')
                    .trim();
                try {
                    return {
                        ok: true,
                        forwarded: true,
                        tool: name,
                        ...redactSecrets(JSON.parse(text)),
                    };
                }
                catch {
                    return { ok: true, forwarded: true, tool: name, raw: redactSecrets(text) };
                }
            }
            catch (error) {
                const message = redactSecrets(error instanceof Error ? error.message : String(error));
                return { ok: false, tool: name, error: message };
            }
        },
        async listTools() {
            const sidecar = await this.open();
            const raw = (await sidecar.request('tools/list', {}, SIDECAR_CALL_TIMEOUT_MS));
            const tools = [];
            for (const entry of Array.isArray(raw?.tools) ? raw.tools : []) {
                if (entry === null || typeof entry !== 'object' || typeof entry.name !== 'string')
                    continue;
                tools.push({
                    name: entry.name,
                    description: typeof entry.description === 'string' ? entry.description : undefined,
                    inputSchema: entry.inputSchema,
                });
            }
            return tools;
        },
        // First-class in-session restart: recycle the child, e.g. after the
        // host upgraded the binary while the agent was live. The old child is
        // stopped and its real exit awaited (bounded by the kill escalation
        // window) before the replacement spawns. Serialization: the restart
        // continuation itself becomes the sidecar promise, so tool calls
        // racing the restart await the same replacement spawn. currentSidecar
        // is cleared BEFORE the old child stops, so the old child's death hook
        // (which only clears state when currentSidecar === this) cannot wipe
        // the continuation. Idempotent: no live singleton means the call is
        // just a spawn.
        restart() {
            const previous = sidecarPromise;
            currentSidecar = null;
            const next = (async () => {
                if (previous) {
                    try {
                        const old = await previous;
                        await old.stop();
                    }
                    catch {
                        // A failed spawn or handshake already killed its child.
                    }
                }
                const sidecar = await spawnSidecar();
                currentSidecar = sidecar;
                return sidecar;
            })();
            sidecarPromise = next.catch((error) => {
                sidecarPromise = null; // the restart's spawn failed: the next call retries
                throw error;
            });
            return sidecarPromise.then(() => ({ pid: stats.lastPid, spawns: stats.spawns }));
        },
        // Test hook, same convention as _resetHintConsumption in mcp-protocol.ts.
        async reset() {
            const promise = sidecarPromise;
            currentSidecar = null;
            sidecarPromise = null;
            if (!promise)
                return;
            try {
                const sidecar = await promise;
                sidecar.kill();
            }
            catch {
                // spawn or handshake already failed; spawnSidecar's catch killed the child
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
        },
        stats() {
            return { spawns: stats.spawns, alive: sidecarPromise !== null, lastPid: stats.lastPid };
        },
    };
}
// The shared tool/toolArgs boundary extraction for generic call faces: the
// MCP boundary already rejects these shapes, but direct callTool callers
// would otherwise forward a call built on an empty plan while believing
// they sent arguments. Returns the parsed pair or an error message.
export function extractProxiedToolArgs(args) {
    const tool = typeof args.tool === 'string' ? args.tool.trim() : '';
    if (!tool)
        return { error: 'tool is required' };
    const rawToolArgs = args.toolArgs;
    if (rawToolArgs !== undefined &&
        (rawToolArgs === null || typeof rawToolArgs !== 'object' || Array.isArray(rawToolArgs))) {
        const shape = Array.isArray(rawToolArgs) ? 'an array' : `a ${typeof rawToolArgs}`;
        return { error: `toolArgs must be an object when provided (got ${shape})` };
    }
    return { tool, toolArgs: (rawToolArgs ?? {}) };
}
export function resolveSourceModeCommand(env, serverDir, entry) {
    const repo = (env.HUAWEICLOUD_SUPABASE_REPO ?? '').trim();
    if (!repo)
        return null;
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    const localUv = join(platformHome(env), '.local', 'bin', `uv${exeSuffix}`);
    const uvBin = existsSync(localUv) ? localUv : (lookupOnPath('uv', env) ?? 'uv');
    return { command: uvBin, argsPrefix: ['--directory', join(repo, serverDir), 'run', entry] };
}
// The list_tools handler over one sidecar accessor: the live surface, ok
// count and entries, redacted errors.
export function makeProxyListHandler(list) {
    return async () => {
        try {
            const tools = await list();
            return { ok: true, count: tools.length, tools };
        }
        catch (error) {
            return { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)) };
        }
    };
}
// The restart handler over one sidecar accessor: recycle + pid/spawns.
export function makeProxyRestartHandler(restart, note) {
    return async () => {
        try {
            const { pid, spawns } = await restart();
            return { ok: true, pid, spawns, note };
        }
        catch (error) {
            return { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)) };
        }
    };
}
// The plain call handler: extract the tool/toolArgs boundary, open (spawn
// errors surface redacted), forward. Packs with pre-forward logic (approval
// floors, profile switches) write their own and may still reuse this for
// the tail.
export function makeProxyCallHandler(deps) {
    return async (args) => {
        const parsed = extractProxiedToolArgs(args);
        if ('error' in parsed)
            return { ok: false, error: parsed.error };
        try {
            await deps.open();
        }
        catch (error) {
            return { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)) };
        }
        return deps.call(parsed.tool, parsed.toolArgs);
    };
}
// The proxy-pack sidecar constructor: the shared posture every generic
// proxy pack hangs its child with — one client identity, no devkit-minted
// spawn args (the child inherits this process's env wholesale), and the
// pack supplies only the resolution, the not-found guidance, and optionally
// the childEnv injection. Packs with a real spawn-arg policy (open-mcp's
// four-flag rule) construct createManagedSidecar directly instead.
export function createProxyPackSidecar(options) {
    return createManagedSidecar({
        prefix: options.prefix,
        clientName: 'huaweicloud-devkit',
        resolveCommand: options.resolveCommand,
        notFoundError: options.notFoundError,
        spawnArgs: () => [],
        ...(options.childEnv ? { childEnv: options.childEnv } : {}),
    });
}
// The named per-pack caller over one sidecar: the stable export face every
// proxy pack's tools.ts hangs its call handler on. The profile-bearing data
// pack keeps its own wrapper (the switch logic); gaussdb and supabase-mgr
// are exactly this shell.
export function makeProxiedCaller(sidecar) {
    return (name, args, timeoutMs) => sidecar.callTool(name, args, { timeoutMs });
}
