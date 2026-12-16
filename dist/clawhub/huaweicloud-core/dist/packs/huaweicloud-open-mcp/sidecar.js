import { isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { DEPENDENCIES, uvBootstrapHint } from "../../lib/dependency-model.js";
import { resolveDependencyCommand } from "../../lib/dep-resolve.js";
import { createManagedSidecar, extractProxiedToolArgs } from "../../lib/jsonrpc-child.js";
import { ensurePackState, packStateDir } from "../../lib/pack-state.js";
// Process-scope singleton for the huaweicloud-open-mcp sidecar, over the
// shared managed-sidecar family (lib/jsonrpc-child.ts). Ownership: the
// sidecar belongs to THIS PROCESS, never to an McpServer object. The
// remote transport constructs and closes a server per HTTP request
// (src/mcp-server-remote.ts), so any lifecycle hooked on server
// construction or close would kill the sidecar once per request. The
// registry imports every pack's handler modules unconditionally, so module
// scope must stay side-effect free: the child spawns lazily on the first
// tool call, which is also what keeps a DEVKIT_PACKS-trimmed server from
// ever spawning it — the tools are not registered, so no call arrives.
//
// Lifetime, protocol, and restart semantics live in the shared family.
// This file keeps the pack's spawn policy (the four-flag rule below), the
// policy-file provisioning, and the stable export face.
const stats = () => sidecar.stats();
export function resolveGatewayCommand(env = process.env) {
    const resolved = resolveDependencyCommand(DEPENDENCIES['open-mcp-gateway'].resolution, env);
    if (!resolved)
        return null;
    return {
        command: resolved.command,
        argsPrefix: [...resolved.argsPrefix],
        fallbackTier: resolved.tier === 'fallback',
    };
}
const SUPPORTED_MODE_TOKENS = new Set(['openapi', 'data']);
// Single definition of the provisioned policy file name: the spawn arg,
// the provisioning call, and the approval module's permanent-grant
// guidance all derive from it, so they cannot drift apart (the gateway
// fail-fasts on a missing --policy target, which is exactly the failure
// pre-spawn provisioning exists to prevent).
export const POLICY_FILE = 'policy';
export function resolveGatewaySpawnArgs(env = process.env) {
    // Relative operator paths are rejected before anything consumes them:
    // the gateway child resolves them against its scratch cwd, this server
    // against its own, and the protected-tree guard against tmpdir — three
    // anchors, three different files. Refusing the ambiguous form is the
    // same philosophy as the guard refusing '..' segments.
    for (const key of ['HUAWEICLOUD_MCP_POLICY_FILE', 'HUAWEICLOUD_MCP_AUDIT_FILE']) {
        const value = (env[key] ?? '').trim();
        if (value !== '' && !isAbsolute(value)) {
            throw new Error(`${key} must be an absolute path (got "${value}"): the gateway child, this server, and the protected-tree guard each resolve relative paths against different working directories.`);
        }
    }
    const args = ['--elicitation', 'off'];
    const mode = (env.HUAWEICLOUD_MCP_MODE ?? '').trim();
    if (mode === '') {
        args.push('--mode', 'openapi');
    }
    else {
        const tokens = mode
            .split(',')
            .map((token) => token.trim())
            .filter((token) => token.length > 0);
        const unsupported = tokens.filter((token) => !SUPPORTED_MODE_TOKENS.has(token));
        if (tokens.length === 0 || unsupported.length > 0) {
            throw new Error(`HUAWEICLOUD_MCP_MODE "${mode}" is not supported by the devkit proxy. Supported: openapi, data (comma-combinable). ` +
                'The gateway discover mode proxies arbitrary external MCP servers and is not modeled by the devkit approval boundary yet.');
        }
        // Operator pinned a mode through the gateway's own env: pass no --mode.
    }
    const policyEnv = (env.HUAWEICLOUD_MCP_POLICY_FILE ?? '').trim();
    let provision = null;
    if (policyEnv === '') {
        const dir = packStateDir('huaweicloud-open-mcp', env);
        provision = { dir, policyPath: join(dir, POLICY_FILE) };
        args.push('--policy', provision.policyPath);
    }
    // The gateway's logging defaults to a RELATIVE logs/ path that it mkdirs
    // at boot: bare, it would drop a logs/ directory into whatever cwd the
    // child inherited and die outright on a read-only cwd. Pin it to tmpdir
    // unless the operator already configured the gateway's own env var.
    if (!(env.HUAWEICLOUD_MCP_LOG_FILE ?? '').trim()) {
        args.push('--log-file', join(tmpdir(), 'huaweicloud-open-mcp.log'));
    }
    return { args, provision };
}
// The shared managed-sidecar singleton. The spawn policy and the policy
// provisioning fold in through the options: spawnArgs raises the
// provisioning (ensurePackState) BEFORE the command resolves into a
// spawn — the gateway fail-fasts on a missing policy file, and a
// devkit-authored provisioning error beats a gateway-authored one.
const sidecar = createManagedSidecar({
    prefix: 'openmcp-gw-',
    clientName: 'huaweicloud-devkit',
    resolveCommand: () => resolveGatewayCommand(),
    notFoundError: `huaweicloud-open-mcp gateway not found. Install it with pip (\`pip install huaweicloud-open-mcp\`) or keep \`uvx\` on PATH to run it without a persistent install (\`uv tool install huaweicloud-open-mcp\` also works). OPENMCP_BIN can point at the gateway binary directly. No Python toolchain on this machine? ${uvBootstrapHint()}`,
    spawnArgs: () => {
        const plan = resolveGatewaySpawnArgs();
        if (plan.provision) {
            ensurePackState('huaweicloud-open-mcp', [POLICY_FILE]);
        }
        return plan.args;
    },
});
export function openMcpSidecar() {
    return sidecar.open();
}
// The gateway's wire envelope reports refusals as {ok:false, reason} inside
// a SUCCESSFUL tools/call result, while every other pack surfaces failures
// as {ok:false, error}. Map reason into error so callers and telemetry see
// one failure shape; reason is kept for gateway fidelity.
function withErrorKey(result) {
    if (result.ok === false && result.error === undefined && typeof result.reason === 'string') {
        return { ...result, error: result.reason };
    }
    return result;
}
// One proxied tools/call, normalized to the devkit result shape. The
// gateway is the authoritative validator of its own tool inputs; the zod
// schemas in tools.ts are a thin boundary guard, so unexpected extras pass
// through and errors surface as {ok:false} rather than throws. Success
// payloads cross this boundary redacted (gateway output can echo secret
// arguments); error paths redact too — refusal prose survives verbatim,
// only credential-shaped values are rewritten.
//
// forwarded marks a COMPLETED proxied tools/call: only the returns past
// the await carry it, never the catch. The catch covers every
// non-round-trip failure (timeout, mid-call child death, spawn/handshake
// failure) and one answered-but-rejected shape: a JSON-RPC error reply
// (Unknown tool) rejects and lands here too — conservative, and
// unreachable for the eval's vocabulary-pinned tasks. Callers
// distinguishing "the gateway answered" from "the call never completed"
// (the eval harness's reached verdict, drift reporting) must read this
// flag, not infer it from tool presence — the catch also sets tool, so
// tool alone proves only that callOpenMcpTool was entered.
export async function callOpenMcpTool(name, args, timeoutMs) {
    const result = await sidecar.callTool(name, args, { timeoutMs, decorate: withErrorKey });
    return withErrorKey(result);
}
// The child's tools/list, normalized for the gateway_list_tools face:
// full entries (descriptions, input schemas) plus the drift report
// against the devkit's static projection (KNOWN_GATEWAY_TOOLS in
// tools.ts).
export async function listGatewayTools() {
    return sidecar.listTools();
}
// Test hooks, same convention as _resetHintConsumption in mcp-protocol.ts.
// lastPid records the most recent spawn attempt's child pid so tests can
// assert orphan-freedom (no live process left) after failure paths.
export function _openMcpSidecarStats() {
    return stats();
}
export async function _resetOpenMcpSidecar() {
    await sidecar.reset();
}
// First-class in-session restart: recycle the gateway child, e.g. after
// the host upgraded the binary (npx huaweicloud-devkit dep install
// open-mcp-gateway) while the agent was live. The old child is stopped and
// its real exit awaited (bounded by the kill escalation window) before the
// replacement spawns, so the upgraded binary is the one that runs.
// In-flight proxied calls are rejected by the pending-entry machinery when
// the old child dies — the restart tool's description sets that
// expectation.
export function restartOpenMcpSidecar() {
    return sidecar.restart();
}
// The generic call-face boundary extraction: shared with the gaussdb pack
// (lib/jsonrpc-child.ts).
export { extractProxiedToolArgs };
