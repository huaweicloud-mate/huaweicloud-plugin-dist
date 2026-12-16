import { readGlobalCredentialsStrict } from "../../auth/credentials.js";
import { asCredentialRecord } from "../../lib/credentials.js";
import { DEPENDENCIES, uvBootstrapHint } from "../../lib/dependency-model.js";
import { resolveDependencyCommand } from "../../lib/dep-resolve.js";
import { createProxyPackSidecar, makeProxiedCaller } from "../../lib/jsonrpc-child.js";
import { supabaseMgrRequestsFile } from "../../lib/supabase-config-diagnostics.js";
import { redactSecrets } from "../../safety-policy.js";
// Process-scope singleton for the supabase-mgr MCP sidecar, over the shared
// managed-sidecar family (lib/jsonrpc-child.ts). The child belongs to THIS
// PROCESS (the remote transport constructs a server per request), and the
// registry imports are unconditional, so module scope stays side-effect
// free: the child spawns lazily on the first tool call — a DEVKIT_PACKS-
// trimmed server never spawns it.
//
// The server does NOT read the devkit S1 file itself: it requires explicit
//
// The server does NOT read the devkit S1 file itself: it requires explicit
// HUAWEICLOUD_ACCESS_KEY/SECRET_KEY/REGION env. The childEnv injection below
// resolves the devkit S1 store per spawn (the same propagation the obs pack
// uses) and injects them, plus HCLOUD_BIN passthrough — the security-group
// tools shell out to KooCLI — and the sensitive-requests registry default.
export function resolveSupabaseMgrCommand(env = process.env) {
    const resolved = resolveDependencyCommand(DEPENDENCIES['supabase-mgr-mcp'].resolution, env);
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
// The sensitive-requests registry default: the operator may set
// HUAWEICLOUD_MCP_RDS_SUPABASE_MGR_REQUESTS_FILE explicitly; otherwise the
// devkit config tree's supabase-requests.json (the path the existing
// rds-supabase-mgr-mcp.ps1 wrapper already uses). The path derivation is
// shared with the read-only diagnosis (lib/supabase-config-diagnostics.ts)
// so the injected value and the reported value can never disagree.
export function resolveMgrRequestsFile(env = process.env) {
    return supabaseMgrRequestsFile(env).path;
}
// Child env, evaluated per spawn: S1 credential propagation + requests-file
// default. Throws with actionable guidance when S1 is missing — the child
// would start but every call would fail auth; a devkit-authored error beats
// a cloud-authored one.
export function supabaseMgrChildEnv(env = process.env) {
    const strict = readGlobalCredentialsStrict();
    if (!strict.ok) {
        throw new Error(`supabase-mgr requires Huawei Cloud credentials: ${strict.error}. ${strict.nextStep}`);
    }
    if (!strict.credentials) {
        throw new Error('supabase-mgr requires Huawei Cloud credentials: the S1 store is empty. Run: npx huaweicloud-devkit auth init');
    }
    const stored = asCredentialRecord(strict.credentials);
    if (!stored?.ak || !stored?.sk) {
        throw new Error('supabase-mgr requires Huawei Cloud credentials: the S1 store has no AK/SK. Run: npx huaweicloud-devkit auth init');
    }
    const out = {
        HUAWEICLOUD_ACCESS_KEY: stored.ak,
        HUAWEICLOUD_SECRET_KEY: stored.sk,
    };
    if (stored.region)
        out.HUAWEICLOUD_REGION = stored.region;
    if (stored.securityToken)
        out.HUAWEICLOUD_SECURITY_TOKEN = stored.securityToken;
    if (!(env.HUAWEICLOUD_MCP_RDS_SUPABASE_MGR_REQUESTS_FILE ?? '').trim()) {
        out.HUAWEICLOUD_MCP_RDS_SUPABASE_MGR_REQUESTS_FILE = resolveMgrRequestsFile(env);
    }
    return out;
}
const sidecar = createProxyPackSidecar({
    prefix: 'supabase-mgr-',
    resolveCommand: () => resolveSupabaseMgrCommand(),
    notFoundError: `supabase-mgr server not found. Install it with pip (\`pip install mcp-huaweicloud-rds-supabase-mgr\`) or keep \`uvx\` on PATH to run it without a persistent install (\`uv tool install mcp-huaweicloud-rds-supabase-mgr\` also works). SUPABASE_MGR_MCP_BIN can point at the server entry directly. No Python toolchain on this machine? ${uvBootstrapHint()}`,
    childEnv: () => supabaseMgrChildEnv(),
});
export function openSupabaseMgrSidecar() {
    return sidecar.open();
}
export const callSupabaseMgrTool = makeProxiedCaller(sidecar);
export async function listSupabaseMgrTools() {
    return sidecar.listTools();
}
export function _supabaseMgrSidecarStats() {
    return sidecar.stats();
}
export async function _resetSupabaseMgrSidecar() {
    await sidecar.reset();
}
export function restartSupabaseMgrSidecar() {
    return sidecar.restart();
}
export function redactError(message) {
    return redactSecrets(message);
}
