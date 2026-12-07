import { createPipToolInstaller } from "./pip-tool.js";
// The gaussdb-mcp installer module: a thin wrapper over the shared
// pip-tool family (pip-tool.ts) pinned to the mcp-huaweicloud-gaussdb
// package. The wrapper keeps the export face the composition table
// (installers/table.ts) imports; the tier chain, receipts, and
// receipt-gated uninstall live in the family. One module per installable
// dependency remains the composition rule. This module must stay
// zod-free: it compiles into the unbundled dist/setup-cli.js graph, where
// only undici exists at runtime.
const GAUSSDB_PACKAGE = 'mcp-huaweicloud-gaussdb';
const installer = createPipToolInstaller('gaussdb-mcp', GAUSSDB_PACKAGE);
export async function installGaussdbTool() {
    return installer.install();
}
export function uninstallGaussdb(receipt, dir, ctx) {
    return installer.uninstall(receipt, dir, ctx);
}
export const GAUSSDB_ESCAPE_HATCH = installer.escapeHatch;
