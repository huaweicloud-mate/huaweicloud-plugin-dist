import { HCLOUD_ESCAPE_HATCH, installKooCli, printKooCliManualInstructions, uninstallHcloud } from "./hcloud.js";
import { GATEWAY_ESCAPE_HATCH, installGatewayTool, uninstallGateway } from "./gateway.js";
import { GAUSSDB_ESCAPE_HATCH, installGaussdbTool, uninstallGaussdb } from "./gaussdb.js";
import { SUPABASE_MGR_ESCAPE_HATCH, installSupabaseMgrTool, uninstallSupabaseMgr } from "./supabase-mgr.js";
import { SUPABASE_DATA_ESCAPE_HATCH, installSupabaseDataTool, uninstallSupabaseData } from "./supabase-data.js";
import { probeHcloud } from "../../hcloud-probe.js";
import { DEPENDENCIES } from "../../lib/dependency-model.js";
export const DEP_INSTALLERS = {
    hcloud: {
        kind: 'cli',
        probe: () => probeHcloud(),
        install: installKooCli,
        manualInstructions: printKooCliManualInstructions,
        escapeHatch: HCLOUD_ESCAPE_HATCH,
        uninstall: uninstallHcloud,
    },
    'open-mcp-gateway': {
        kind: 'managed-child',
        install: installGatewayTool,
        confirmPromptSuffix: '(uv tool install / pipx / pip)',
        escapeHatch: GATEWAY_ESCAPE_HATCH,
        uninstall: uninstallGateway,
    },
    'gaussdb-mcp': {
        kind: 'managed-child',
        install: installGaussdbTool,
        confirmPromptSuffix: '(uv tool install / pipx / pip)',
        escapeHatch: GAUSSDB_ESCAPE_HATCH,
        uninstall: uninstallGaussdb,
    },
    'supabase-mgr-mcp': {
        kind: 'managed-child',
        install: installSupabaseMgrTool,
        confirmPromptSuffix: '(uv tool install / pipx / pip)',
        escapeHatch: SUPABASE_MGR_ESCAPE_HATCH,
        uninstall: uninstallSupabaseMgr,
    },
    'supabase-data-mcp': {
        kind: 'managed-child',
        install: installSupabaseDataTool,
        confirmPromptSuffix: '(uv tool install / pipx / pip)',
        escapeHatch: SUPABASE_DATA_ESCAPE_HATCH,
        uninstall: uninstallSupabaseData,
    },
    devbridge: null,
};
// The one lookup every dispatch site shares. Null exactly for
// sandbox-resident ids — the same fact the catalog's kind records, read
// through the table so callers never compare ids by hand.
export function installerFor(id) {
    return DEP_INSTALLERS[id];
}
