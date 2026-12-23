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
import { getActor } from "../../plugins/actor.js";
import type { AuditCall } from "../../plugins/audit-calls.js";
import { DatabaseSaveTrigger } from "../../database/database-save-trigger.js";
import { PermissionManager } from "../../rbac/permission-manager.js";

function actingUser(): string {
  const actor = getActor();
  if (!actor) throw new Error("This call needs an acting user");
  return actor;
}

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
      const userId = actingUser();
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

    exportMany: async (options?: {
      share?: boolean;
      hostIds?: number[];
    }): Promise<PluginHostExport> => {
      const share = options?.share === true;
      try {
        const userId = actingUser();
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
