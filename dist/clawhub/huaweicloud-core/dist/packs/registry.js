import { updatePack } from "./update/pack.js";
import { sandboxPack } from "./sandbox/pack.js";
import { authPack } from "./auth/pack.js";
import { obsPack } from "./obs/pack.js";
import { voucherPack } from "./voucher/pack.js";
import { discoveryPack } from "./discovery/pack.js";
import { huaweicloudCliPack } from "./huaweicloud-cli/pack.js";
import { huaweicloudOpenMcpPack } from "./huaweicloud-open-mcp/pack.js";
import { secretsPack } from "./secrets/pack.js";
import { gaussdbPack } from "./gaussdb/pack.js";
import { GAUSSDB_TOOL_HANDLERS } from "./gaussdb/tools.js";
import { supabaseMgrPack } from "./supabase-mgr/pack.js";
import { SUPABASE_MGR_TOOL_HANDLERS } from "./supabase-mgr/tools.js";
import { supabaseDataPack } from "./supabase-data/pack.js";
import { SUPABASE_DATA_TOOL_HANDLERS } from "./supabase-data/tools.js";
import { UPDATE_TOOL_HANDLERS } from "./update/tools.js";
import { SANDBOX_TOOL_HANDLERS } from "./sandbox/tools.js";
import { AUTH_TOOL_HANDLERS } from "./auth/tools.js";
import { OBS_TOOL_HANDLERS } from "./obs/tools.js";
import { VOUCHER_TOOL_HANDLERS } from "./voucher/tools.js";
import { DISCOVERY_TOOL_HANDLERS } from "./discovery/tools.js";
import { HUAWEICLOUD_OPEN_MCP_TOOL_HANDLERS } from "./huaweicloud-open-mcp/tools.js";
import { HUAWEICLOUD_CLI_TOOL_HANDLERS, HUAWEICLOUD_CLI_APPROVAL_SPECS } from "./huaweicloud-cli/tools.js";
import { SANDBOX_APPROVAL_SPECS } from "./sandbox/approval.js";
import { SECRETS_TOOL_HANDLERS } from "./secrets/tools.js";
import { AUTH_APPROVAL_SPECS } from "./auth/approval.js";
import { OBS_APPROVAL_SPECS } from "./obs/approval.js";
import { UPDATE_APPROVAL_SPECS } from "./update/approval.js";
import { SECRETS_APPROVAL_SPECS } from "./secrets/approval.js";
import { PACKS_CONFIGURE_APPROVAL_SPEC } from "../packs-configure.js";
import { APPROVAL_TOOLS } from "../approval-roster.js";
// PackId and the Pack interface live in src/lib/pack-types.ts alongside
// PackToolDefinition, so packs and the registry share one vocabulary module.
// PACK_OF is the single source of truth for tool → pack ownership. The
// satisfies check turns a missing or extra key into a compile error, so this
// map always covers exactly the TOOL_DEFINITIONS registry.
export const PACK_OF = {
    huaweicloud_check_cli: 'huaweicloud-cli',
    huaweicloud_plan_cli_command: 'huaweicloud-cli',
    huaweicloud_run_readonly_command: 'huaweicloud-cli',
    huaweicloud_list_operations: 'huaweicloud-cli',
    huaweicloud_run_approved_command: 'huaweicloud-cli',
    huaweicloud_show_profile_redacted: 'huaweicloud-cli',
    huaweicloud_hook_check_command: 'core',
    huaweicloud_hook_check_artifacts: 'core',
    huaweicloud_hook_check_deploy_plan: 'core',
    huaweicloud_service_catalog: 'core',
    huaweicloud_explain_error: 'core',
    huaweicloud_search_docs: 'core',
    huaweicloud_retrieve_skill: 'core',
    huaweicloud_skill_loaded: 'core',
    huaweicloud_list_regions: 'huaweicloud-cli',
    huaweicloud_get_regional_availability: 'core',
    huaweicloud_list_packs: 'core',
    huaweicloud_pack_info: 'core',
    huaweicloud_list_skills: 'core',
    huaweicloud_packs_configure: 'core',
    huaweicloud_submit_feedback: 'core',
    huaweicloud_search_marketplace: 'discovery',
    huaweicloud_get_service_icon: 'discovery',
    huaweicloud_detect_framework: 'discovery',
    huaweicloud_setup_obs_config: 'obs',
    huaweicloud_obs_set_website_config: 'obs',
    huaweicloud_obs_set_cors: 'obs',
    huaweicloud_auth_status: 'auth',
    huaweicloud_auth_sync: 'auth',
    huaweicloud_auth_init: 'auth',
    huaweicloud_auth_switch: 'auth',
    huaweicloud_auth_confirm: 'auth',
    huaweicloud_check_account_type: 'auth',
    huaweicloud_sandbox_exec_with_session: 'sandbox',
    huaweicloud_sandbox_exec_one_shot: 'sandbox',
    huaweicloud_sandbox_exec_poll: 'sandbox',
    huaweicloud_sandbox_close_session: 'sandbox',
    huaweicloud_sandbox_upload_file: 'sandbox',
    huaweicloud_sandbox_upload_project: 'sandbox',
    huaweicloud_sandbox_deploy_nginx: 'sandbox',
    huaweicloud_sandbox_deploy_check: 'sandbox',
    huaweicloud_sandbox_expose_tunnel: 'sandbox',
    huaweicloud_sandbox_expose_poll: 'sandbox',
    huaweicloud_sandbox_renew_tunnel: 'sandbox',
    huaweicloud_sandbox_keepalive_watchdog: 'sandbox',
    huaweicloud_sandbox_check_user: 'sandbox',
    huaweicloud_sandbox_sign_agreement: 'sandbox',
    huaweicloud_sandbox_connect: 'sandbox',
    huaweicloud_sandbox_credentials: 'sandbox',
    huaweicloud_sandbox_shutdown: 'sandbox',
    huaweicloud_voucher_status: 'voucher',
    huaweicloud_voucher_claim: 'voucher',
    huaweicloud_competition_voucher_claim: 'voucher',
    huaweicloud_competition_practice_voucher_claim: 'voucher',
    huaweicloud_check_update: 'update',
    huaweicloud_upgrade: 'update',
    huaweicloud_gateway_list_tools: 'huaweicloud-open-mcp',
    huaweicloud_gateway_call: 'huaweicloud-open-mcp',
    huaweicloud_gateway_restart: 'huaweicloud-open-mcp',
    huaweicloud_secret_set: 'secrets',
    huaweicloud_secret_list: 'secrets',
    huaweicloud_secret_delete: 'secrets',
    huaweicloud_gaussdb_list_tools: 'gaussdb',
    huaweicloud_gaussdb_call: 'gaussdb',
    huaweicloud_gaussdb_restart: 'gaussdb',
    huaweicloud_supabase_mgr_list_tools: 'supabase-mgr',
    huaweicloud_supabase_mgr_call: 'supabase-mgr',
    huaweicloud_supabase_mgr_restart: 'supabase-mgr',
    huaweicloud_supabase_data_list_tools: 'supabase-data',
    huaweicloud_supabase_data_call: 'supabase-data',
    huaweicloud_supabase_data_restart: 'supabase-data',
};
// Central pack dispatch table: the nine per-pack handler maps merged once
// (DISCOVERY, OBS, AUTH, SANDBOX, VOUCHER, UPDATE, OPENAPI, HUAWEICLOUD_CLI,
// SECRETS).
// The satisfies check closes the loop at compile time — a pack tool that
// exists in PACK_OF but has no merged handler entry (missing from a pack's
// X_TOOL_HANDLERS, or a whole pack's spread forgotten here) fails the build
// instead of failing at call time. Same spread-merge shape as TOOL_SCHEMAS
// in tool-schemas.ts.
export const PACK_TOOL_HANDLERS = {
    ...DISCOVERY_TOOL_HANDLERS,
    ...OBS_TOOL_HANDLERS,
    ...AUTH_TOOL_HANDLERS,
    ...SANDBOX_TOOL_HANDLERS,
    ...VOUCHER_TOOL_HANDLERS,
    ...UPDATE_TOOL_HANDLERS,
    ...HUAWEICLOUD_OPEN_MCP_TOOL_HANDLERS,
    ...HUAWEICLOUD_CLI_TOOL_HANDLERS,
    ...SECRETS_TOOL_HANDLERS,
    ...GAUSSDB_TOOL_HANDLERS,
    ...SUPABASE_MGR_TOOL_HANDLERS,
    ...SUPABASE_DATA_TOOL_HANDLERS,
};
// Runtime guard over the same table: true exactly for the PackToolName
// literals. callTool dispatches pack tools through it before the core
// switch, and the narrowing it provides is what keeps the switch's
// never-guard honest about covering only the core remainder.
export function isPackToolName(name) {
    return Object.hasOwn(PACK_TOOL_HANDLERS, name);
}
export const APPROVAL_SPECS = {
    ...HUAWEICLOUD_CLI_APPROVAL_SPECS,
    ...SANDBOX_APPROVAL_SPECS,
    ...AUTH_APPROVAL_SPECS,
    ...OBS_APPROVAL_SPECS,
    ...UPDATE_APPROVAL_SPECS,
    ...SECRETS_APPROVAL_SPECS,
    huaweicloud_packs_configure: PACKS_CONFIGURE_APPROVAL_SPEC,
};
// Per-pack tool lists invert PACK_OF instead of hand-writing name lists, so a
// pack can never claim an unassigned or non-existent tool.
function toolsFor(id) {
    return Object.keys(PACK_OF).filter((tool) => PACK_OF[tool] === id);
}
// skills are claims over the plugin skills/ directories; the pack tests fail
// when one is claimed twice, left unclaimed, or removed. Every skill's
// authoritative source lives in its owning pack's skills/ dir — the six
// meta-skills in src/packs/core/skills/, the twenty service skills in
// src/packs/huaweicloud-cli/skills/ — generated into the runtime tree by
// scripts/sync-skills.mjs.
export const PACKS = [
    {
        id: 'core',
        title: 'Core',
        description: 'KooCLI command planning and execution, hook risk checks, capability catalog, documentation and skill retrieval, region discovery, and DevKit feedback submission for Huawei Cloud agent tasks.',
        skills: [
            'huaweicloud-api-and-sdk',
            'huaweicloud-capability-discovery',
            'huaweicloud-cli-and-auth',
            'huaweicloud-core',
            'huaweicloud-safety',
            'huaweicloud-troubleshooting',
        ],
        tools: toolsFor('core'),
    },
    huaweicloudCliPack,
    sandboxPack,
    authPack,
    obsPack,
    voucherPack,
    updatePack,
    discoveryPack,
    huaweicloudOpenMcpPack,
    secretsPack,
    gaussdbPack,
    supabaseMgrPack,
    supabaseDataPack,
];
