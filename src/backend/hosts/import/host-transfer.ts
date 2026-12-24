/**
 * Importing and exporting the acting user's hosts, for features and for
 * ctx.hosts. The same code the host routes run, plus the role checks, one
 * batched save and an audit row in the owner's name.
 */

import type {
  PluginHostExport,
  PluginHostImportOptions,
  PluginHostImportResult,
} from "../../plugins/sdk/backend.js";
import { actingUser } from "../../plugins/actor.js";
import type { AuditCall } from "../../plugins/audit-calls.js";
import { DatabaseSaveTrigger } from "../../database/database-save-trigger.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import type { GraphHost } from "./host-import.js";

async function requirePermissions(userId: string, names: string[]) {
  const permissions = PermissionManager.getInstance();
  for (const name of names) {
    if (!(await permissions.hasPermission(userId, name))) {
      throw new Error(`The acting user lacks the ${name} permission`);
    }
  }
}

function toResult(
  results: Awaited<ReturnType<typeof import("./host-import.js").runBulkImport>>,
): PluginHostImportResult {
  return {
    success: results.success,
    updated: results.updated,
    skipped: results.skipped,
    failed: results.failed,
    errors: results.errors,
    createdHostIds: results.createdHostIds,
    ...(results.rolledBack ? { rolledBack: true } : {}),
  };
}

export function createHostTransfer({ audit }: { audit: AuditCall }) {
  const runImport = async (
    action: string,
    run: (userId: string) => Promise<PluginHostImportResult>,
  ): Promise<PluginHostImportResult> => {
    try {
      const userId = actingUser("ctx.hosts");
      await requirePermissions(userId, ["hosts.create", "hosts.edit"]);

      const result = await DatabaseSaveTrigger.batched(() => run(userId))();
      await audit(
        action,
        `${result.success} created, ${result.updated} updated, ${result.skipped} skipped, ${result.failed} failed`,
        { success: true },
      );
      return result;
    } catch (error) {
      await audit(action, "host import", {
        success: false,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  };

  return {
    importMany: (hosts: unknown[], options?: PluginHostImportOptions) =>
      runImport("hosts_import", async (userId) => {
        const { runBulkImport } = await import("./host-import.js");
        return toResult(
          await runBulkImport(userId, {
            hosts,
            overwrite: options?.overwrite,
            credentials: options?.credentials,
            atomic: options?.atomic,
          }),
        );
      }),

    importSshConfig: (
      content: string,
      options?: { overwrite?: boolean; atomic?: boolean },
    ) =>
      runImport("hosts_import_ssh_config", async (userId) => {
        const { runSshConfigImport } = await import("./host-import.js");
        return toResult(
          await runSshConfigImport(userId, {
            content,
            overwrite: options?.overwrite,
            atomic: options?.atomic,
          }),
        );
      }),

    /**
     * Core only: another app's hosts with the jumps between them, in one go.
     * Not part of the plugin API.
     */
    importGraph: (
      hosts: GraphHost[],
      options: {
        overwrite?: boolean;
        anyUsernameOptional?: boolean;
        matchJumps?: boolean;
      },
    ) =>
      runImport("hosts_import", async (userId) => {
        const { runGraphImport } = await import("./host-import.js");
        return toResult(await runGraphImport(userId, { hosts, ...options }));
      }),

    /**
     * Core only: every host of a backup in one import. Split up, a host could
     * land in another part than its jump host or parent host, and fail.
     * Not part of the plugin API.
     */
    importBackup: (
      hosts: unknown[],
      options: { overwrite?: boolean; credentials?: unknown[] },
    ) =>
      runImport("hosts_import", async (userId) => {
        const { runBulkImport } = await import("./host-import.js");
        return toResult(
          await runBulkImport(userId, {
            hosts,
            ...options,
            maxHosts: hosts.length,
          }),
        );
      }),

    /** Which implied jump hosts the user already has, by index. */
    findImpliedHosts: async (hosts: GraphHost[]) => {
      const { matchImpliedHosts } = await import("./host-import.js");
      return matchImpliedHosts(actingUser("ctx.hosts"), hosts);
    },

    exportMany: async (options?: {
      share?: boolean;
      hostIds?: number[];
    }): Promise<PluginHostExport> => {
      const share = options?.share === true;
      try {
        const userId = actingUser("ctx.hosts");
        const { exportAllHosts } = await import("./host-export.js");
        const exported = await exportAllHosts(userId, share, options?.hostIds);
        await audit(
          "export_hosts",
          `exported ${exported.hosts.length} hosts${share ? " without secrets" : " with secrets"}`,
          { success: true },
        );
        return exported;
      } catch (error) {
        await audit("export_hosts", share ? "share export" : "full export", {
          success: false,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    },
  };
}
