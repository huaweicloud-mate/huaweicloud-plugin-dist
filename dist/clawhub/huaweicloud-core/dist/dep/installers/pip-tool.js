import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { recordInstallReceipt, removeReceipt, } from "../receipts.js";
import { lookupOnPath, platformHome } from "../../lib/dep-resolve.js";
import { uvBootstrapHint } from "../../lib/dependency-model.js";
// The shared pip-tool installer family: the package-manager tier chain
// (uv → pipx → pip3 --user), the tier receipts that make uninstall
// tier-aware, and the receipt-gated uninstall — parameterized by the PyPI
// package name and the dependency id. The managed-child installers
// (installers/gateway.ts, installers/gaussdb.ts) are thin wrappers over
// this factory. One module per installable dependency remains the
// composition rule (the wrappers keep their export faces); this module
// owns the shared logic so a second managed-child installer is data, not
// a copy. Must stay zod-free: it compiles into the unbundled
// dist/setup-cli.js graph, where only undici exists at runtime.
const WARN = '  \x1b[33m[WARN]\x1b[0m';
const INSTALL_TIMEOUT_MS = 300_000;
function findHostTool(name, env = process.env) {
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    const local = join(platformHome(env), '.local', 'bin', `${name}${exeSuffix}`);
    return existsSync(local) ? local : lookupOnPath(name, env);
}
function outputTail(text, maxLines = 4) {
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    return lines.slice(-maxLines).join('\n  ');
}
function reportInstallFailure(tool, status, stdout, stderr) {
    console.log(`${WARN} ${tool} failed (exit ${status === null ? 'timeout/kill' : status})`);
    const tail = outputTail(`${stdout}\n${stderr}`);
    if (tail)
        console.log(`  ${tail}`);
}
export function createPipToolInstaller(dependencyId, packageName) {
    const UNINSTALL_ARGS = {
        uv: ['tool', 'uninstall', packageName],
        pipx: ['uninstall', packageName],
        // -y because dep uninstall runs where pip's confirmation prompt would
        // hang a non-TTY session (same discipline as obsutil's -f). No --user:
        // pip rejects it on uninstall (exit 2, verified on pip 24.0), and pip
        // removes from the user site when run as that user anyway.
        pip3: ['uninstall', '-y', packageName],
    };
    const ESCAPE_HATCH = `Escape hatch: uv tool uninstall ${packageName} (or pipx uninstall ${packageName} / pip3 uninstall -y ${packageName})`;
    return {
        // Persistent installer. uv is preferred (fast, no PEP 668 friction,
        // installs into ~/.local/bin where the resolution chain looks), then
        // pipx, then pip3 --user.
        async install() {
            const uv = findHostTool('uv');
            if (uv) {
                console.log(`Installing ${packageName} via uv (${uv})...`);
                const r = spawnSync(uv, ['tool', 'install', packageName], {
                    encoding: 'utf8',
                    timeout: INSTALL_TIMEOUT_MS,
                    windowsHide: true,
                });
                if (r.status === 0) {
                    recordInstallReceipt({
                        binary: dependencyId,
                        provisioner: 'devkit',
                        tier: 'uv',
                        installedAt: new Date().toISOString(),
                    });
                    return { ok: true, tier: 'uv' };
                }
                reportInstallFailure('uv tool install', r.status, String(r.stdout || ''), String(r.stderr || ''));
            }
            const pipx = findHostTool('pipx');
            if (pipx) {
                console.log(`Installing ${packageName} via pipx (${pipx})...`);
                const r = spawnSync(pipx, ['install', packageName], {
                    encoding: 'utf8',
                    timeout: INSTALL_TIMEOUT_MS,
                    windowsHide: true,
                });
                if (r.status === 0) {
                    recordInstallReceipt({
                        binary: dependencyId,
                        provisioner: 'devkit',
                        tier: 'pipx',
                        installedAt: new Date().toISOString(),
                    });
                    return { ok: true, tier: 'pipx' };
                }
                reportInstallFailure('pipx install', r.status, String(r.stdout || ''), String(r.stderr || ''));
            }
            const pip3 = findHostTool('pip3');
            if (pip3) {
                console.log(`Installing ${packageName} via pip3 --user (${pip3})...`);
                const r = spawnSync(pip3, ['install', '--user', packageName], {
                    encoding: 'utf8',
                    timeout: INSTALL_TIMEOUT_MS,
                    windowsHide: true,
                });
                if (r.status === 0) {
                    if (process.platform === 'win32') {
                        console.log(`${WARN} pip --user puts the package in the Python Scripts dir, which may not be on PATH.`);
                        console.log(`        Prefer uv/uvx (https://docs.astral.sh/uv/) so it resolves everywhere.`);
                    }
                    recordInstallReceipt({
                        binary: dependencyId,
                        provisioner: 'devkit',
                        tier: 'pip3',
                        installedAt: new Date().toISOString(),
                    });
                    return { ok: true, tier: 'pip3' };
                }
                const out = `${r.stdout || ''}\n${r.stderr || ''}`;
                if (/externally-managed/i.test(out)) {
                    console.log(`${WARN} pip3 refused the install (PEP 668 externally-managed environment).`);
                    console.log(`        Use: uv tool install ${packageName}`);
                }
                else {
                    reportInstallFailure('pip3 install --user', r.status, String(r.stdout || ''), String(r.stderr || ''));
                }
                return { ok: false, tier: 'pip3' };
            }
            console.log(`${WARN} No uv, pipx, or pip3 found. ${uvBootstrapHint()}`);
            return { ok: false, tier: null };
        },
        uninstall(receipt, dir, ctx) {
            const env = ctx.env;
            const resolve = ctx.resolveDependency;
            const tier = receipt.tier;
            if (tier) {
                // Tier-aware: a bare rm would orphan uv/pipx tool metadata. The tier
                // tool that placed the package is the tool that knows how to
                // withdraw it.
                const args = UNINSTALL_ARGS[tier];
                const tool = findHostTool(tier, env);
                if (tool) {
                    const r = ctx.runCommand(tool, args);
                    if (r.status === 0) {
                        removeReceipt(dependencyId, dir);
                        return {
                            ok: true,
                            message: `Uninstalled the devkit-installed ${dependencyId} via ${tier}: ${tool} ${args.join(' ')}`,
                        };
                    }
                    const tail = outputTail(`${r.stdout}\n${r.stderr}`);
                    const resolved = resolve(dependencyId, env);
                    if (!resolved || resolved.tier === 'fallback') {
                        // The tier tool refused because nothing is installed under it,
                        // and no persistent binary resolves either: converged, receipt
                        // cleared.
                        removeReceipt(dependencyId, dir);
                        return {
                            ok: true,
                            message: `${dependencyId} was already gone (${tier} reported: ${tail || `exit ${r.status}`}); removed the receipt.`,
                        };
                    }
                    return {
                        ok: false,
                        message: `${tier} uninstall failed (exit ${r.status ?? 'killed'}): ${tail || 'no output'}`,
                        detail: [
                            `A binary still resolves at ${resolved.command}. Remove it manually (${ESCAPE_HATCH}), then re-run dep uninstall ${dependencyId} to clear the receipt.`,
                        ],
                    };
                }
            }
            // No usable tier, or the tier tool is gone: fall back to removing the
            // resolved binary directly, and say so. Candidate tier only — the env
            // override is the user's file, and a PATH hit is not provably
            // devkit's.
            const resolved = resolve(dependencyId, env);
            if (resolved && resolved.tier === 'candidate') {
                try {
                    rmSync(resolved.command);
                }
                catch (error) {
                    return {
                        ok: false,
                        message: `Failed to remove ${resolved.command}: ${error instanceof Error ? error.message : String(error)}. Remove it manually, then re-run dep uninstall ${dependencyId} to clear the receipt.`,
                    };
                }
                removeReceipt(dependencyId, dir);
                return {
                    ok: true,
                    message: tier
                        ? `${tier} is no longer installed, so its uninstall command cannot run; removed the binary directly: ${resolved.command}`
                        : `The receipt records no install tier; removed the binary directly: ${resolved.command}`,
                };
            }
            removeReceipt(dependencyId, dir);
            return {
                ok: true,
                message: `${dependencyId} was already gone (no persistent install resolves); removed the stale receipt.`,
            };
        },
        escapeHatch: ESCAPE_HATCH,
    };
}
