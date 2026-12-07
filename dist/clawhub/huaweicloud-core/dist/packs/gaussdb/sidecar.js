import { DEPENDENCIES } from "../../lib/dependency-model.js";
import { resolveDependencyCommand } from "../../lib/dep-resolve.js";
import { createManagedSidecar, extractProxiedToolArgs } from "../../lib/jsonrpc-child.js";
export function resolveGaussdbCommand(env = process.env) {
    const resolved = resolveDependencyCommand(DEPENDENCIES['gaussdb-mcp'].resolution, env);
    if (!resolved)
        return null;
    return { command: resolved.command, argsPrefix: [...resolved.argsPrefix] };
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
const sidecar = createManagedSidecar({
    prefix: 'gaussdb-mcp-',
    clientName: 'huaweicloud-devkit',
    resolveCommand: () => resolveGaussdbCommand(),
    notFoundError: 'gaussdb MCP server not found. Install it with pip (`pip install mcp-huaweicloud-gaussdb`) or keep `uvx` on PATH to run it without a persistent install (`uv tool install mcp-huaweicloud-gaussdb` also works). GAUSSDB_MCP_BIN can point at the server entry directly.',
    spawnArgs: () => resolveGaussdbSpawnArgs().args,
});
export function openGaussdbSidecar() {
    return sidecar.open();
}
// One proxied tools/call, normalized to the devkit result shape. The
// gaussdb server is the authoritative validator of its own tool inputs
// (and the owner of its confirm/READ_ONLY security model); the zod schemas
// in tools.ts are a thin boundary guard, so unexpected extras pass through
// and errors surface as {ok:false} rather than throws. Success payloads
// cross this boundary redacted; error paths redact too.
export async function callGaussdbTool(name, args, timeoutMs) {
    return sidecar.callTool(name, args, { timeoutMs });
}
// The child's tools/list, normalized for the gaussdb_list_tools face.
export async function listGaussdbTools() {
    return sidecar.listTools();
}
// Test hooks, same convention as the open-mcp sidecar. lastPid records the
// most recent spawn attempt's child pid so tests can assert
// orphan-freedom after failure paths.
export function _gaussdbSidecarStats() {
    return sidecar.stats();
}
export async function _resetGaussdbSidecar() {
    await sidecar.reset();
}
// First-class in-session restart: recycle the gaussdb child, e.g. after
// the host upgraded the server while the agent was live. The old child is
// stopped and its real exit awaited before the replacement spawns.
export function restartGaussdbSidecar() {
    return sidecar.restart();
}
export { extractProxiedToolArgs };
