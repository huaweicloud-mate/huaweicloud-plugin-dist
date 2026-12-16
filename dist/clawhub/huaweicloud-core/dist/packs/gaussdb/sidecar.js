import { DEPENDENCIES, uvBootstrapHint } from "../../lib/dependency-model.js";
import { resolveDependencyCommand } from "../../lib/dep-resolve.js";
import { createProxyPackSidecar, makeProxiedCaller } from "../../lib/jsonrpc-child.js";
// Process-scope singleton for the gaussdb MCP sidecar, over the shared
// managed-sidecar family (lib/jsonrpc-child.ts). Ownership mirrors the
// open-mcp gateway sidecar: the child belongs to THIS PROCESS, never to an
// McpServer object — the remote transport constructs a server per request,
// so any lifecycle hooked on server construction would kill the child once
// per request. Registry imports are unconditional, so module scope stays
// side-effect free: the child spawns lazily on the first tool call, which
// is also what keeps a DEVKIT_PACKS-trimmed server from ever spawning it.
//
// The tools.ts face consumes the sidecar object directly (call/list/restart
// are one-line delegations the shared factories bind); this file owns the
// resolution and the test hooks.
// Supported install paths, in resolution order: GAUSSDB_MCP_BIN (absolute
// path to the server entry; tests point it at a fake) → a persistent
// install on disk (~/.local/bin covers pip --user, pipx, and uv tool
// install; the PATH lookup covers venvs) → the uvx fallback, which runs
// mcp_huaweicloud_gaussdb with no persistent install at all. Resolution
// data lives in DEPENDENCIES ('gaussdb-mcp'.resolution), shared with
// install-time provisioning, so the binary that was installed is the
// binary that runs.
export function resolveGaussdbCommand(env = process.env) {
    const resolved = resolveDependencyCommand(DEPENDENCIES['gaussdb-mcp'].resolution, env);
    if (!resolved)
        return null;
    return {
        command: resolved.command,
        argsPrefix: [...resolved.argsPrefix],
        // The uvx fallback needs the extended handshake window (a cold uvx
        // downloads the package before the server answers initialize).
        fallbackTier: resolved.tier === 'fallback',
    };
}
// The devkit's spawn-arg policy for the gaussdb child. The server takes no
// devkit-minted flags: its behavior surface is environment variables it
// reads itself (HUAWEICLOUD_MCP_READ_ONLY, HUAWEICLOUD_MCP_GUARDRAILS_CONFIG,
// HUAWEICLOUD_MCP_AUDIT_FILE, ...). An operator who sets any of them in the
// MCP server env owns the posture; the devkit adds nothing. The child
// inherits this process's env wholesale — that is how the devkit S1 file
// path and any operator overrides reach it.
export function resolveGaussdbSpawnArgs(_env = process.env) {
    return { args: [] };
}
export const gaussdbSidecar = createProxyPackSidecar({
    prefix: 'gaussdb-mcp-',
    resolveCommand: () => resolveGaussdbCommand(),
    notFoundError: `gaussdb MCP server not found. Install it with pip (\`pip install mcp-huaweicloud-gaussdb\`) or keep \`uvx\` on PATH to run it without a persistent install (\`uv tool install mcp-huaweicloud-gaussdb\` also works). GAUSSDB_MCP_BIN can point at the server entry directly. No Python toolchain on this machine? ${uvBootstrapHint()}`,
});
// Test hooks, same convention as the open-mcp sidecar. lastPid records the
// most recent spawn attempt's child pid so tests can assert orphan-freedom
// after failure paths.
export function _gaussdbSidecarStats() {
    return gaussdbSidecar.stats();
}
export async function _resetGaussdbSidecar() {
    await gaussdbSidecar.reset();
}
export const callGaussdbTool = makeProxiedCaller(gaussdbSidecar);
export async function listGaussdbTools() {
    return gaussdbSidecar.listTools();
}
export function openGaussdbSidecar() {
    return gaussdbSidecar.open();
}
export function restartGaussdbSidecar() {
    return gaussdbSidecar.restart();
}
