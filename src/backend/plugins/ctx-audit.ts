/**
 * ctx.audit.subscribe, list and exportBatches: reading the audit trail,
 * behind audit:read. Writing lines (record) stays in ctx.ts.
 */

import type {
  PluginAudit,
  PluginAuditFilters,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { assertCapability, capabilityRefused } from "./permissions.js";
import type { DisposableBag } from "./disposables.js";
import { onAuditEntry } from "../audit/audit-hooks.js";
import { auditEntry } from "../audit/audit-entry.js";

type AuditFn = (
  action: string,
  details: string,
  outcome: { success: boolean; errorMessage?: string },
) => Promise<void>;

interface Deps {
  manifest: PluginManifest;
  bag: DisposableBag;
  audit: AuditFn;
}

const MAX_PAGE = 200;
const MAX_BATCH = 1000;

export function createPluginAuditReader(
  deps: Deps,
): Pick<PluginAudit, "subscribe" | "list" | "exportBatches" | "chain"> {
  const { manifest, bag, audit } = deps;
  const require = (action: string) =>
    assertCapability(manifest.id, "audit:read", manifest.capabilities, action);

  return {
    subscribe: (handler) => {
      if (!manifest.capabilities.includes("audit:read")) {
        throw capabilityRefused(manifest.id, "audit:read", "audit_subscribe");
      }
      let remove: (() => void) | null = null;
      let forgetBag: (() => void) | null = null;
      let disposed = false;
      const cleanup = () => {
        disposed = true;
        remove?.();
        remove = null;
      };
      // Granted state is checked once, then every line is delivered until
      // unsubscribed; a revoked grant stops the next subscribe.
      void require("audit_subscribe")
        .then(async () => {
          if (disposed) return;
          await audit("audit_subscribe", "listened to the audit log", {
            success: true,
          });
          if (disposed) return;
          remove = onAuditEntry((entry) => {
            handler({
              timestamp: entry.timestamp.toISOString(),
              userId: entry.userId,
              username: entry.username,
              action: entry.action,
              resourceType: entry.resourceType,
              resourceId: entry.resourceId ?? null,
              resourceName: entry.resourceName ?? null,
              details: entry.details ?? null,
              ipAddress: entry.ipAddress ?? null,
              userAgent: entry.userAgent ?? null,
              success: entry.success,
              errorMessage: entry.errorMessage ?? null,
              ...(entry.id !== undefined ? { id: entry.id } : {}),
              hash: entry.hash ?? null,
              prevHash: entry.prevHash ?? null,
            });
          });
        })
        .catch(() => {});
      forgetBag = bag.add(cleanup, "audit subscription");
      return () => {
        cleanup();
        forgetBag?.();
      };
    },

    list: async (options) => {
      await require("audit_list");
      const { createCurrentAuditLogRepository } =
        await import("../database/repositories/factory.js");
      const limit = Math.min(MAX_PAGE, Math.max(1, options?.limit ?? 50));
      const page = await createCurrentAuditLogRepository().listPage({
        filters: options?.filters ?? {},
        limit,
        offset: Math.max(0, options?.offset ?? 0),
      });
      await audit("audit_list", "read audit log entries", { success: true });
      return { entries: page.logs.map(auditEntry), total: page.total };
    },

    chain: {
      status: async () => {
        await require("audit_chain_status");
        const { lastAuditChainResult } =
          await import("../audit/audit-chain.js");
        return lastAuditChainResult();
      },
      verify: async () => {
        await require("audit_chain_verify");
        const { runAuditChainCheck } = await import("../audit/audit-chain.js");
        const result = await runAuditChainCheck();
        await audit("audit_chain_verify", "checked the audit log chain", {
          success: true,
        });
        return result;
      },
      checkHead: async (head) => {
        await require("audit_chain_check_head");
        if (
          !head ||
          typeof head.id !== "number" ||
          !Number.isInteger(head.id) ||
          typeof head.hash !== "string" ||
          !/^[0-9a-f]{64}$/.test(head.hash)
        ) {
          throw new Error("A head needs a whole number id and a sha256 hash");
        }
        const { checkSavedHead } = await import("../audit/audit-chain.js");
        const result = await checkSavedHead({ id: head.id, hash: head.hash });
        await audit(
          "audit_chain_check_head",
          `compared a saved head at entry ${head.id}`,
          { success: true },
        );
        return result;
      },
    },

    exportBatches: async function* (
      filters?: PluginAuditFilters,
      batchSize?: number,
    ) {
      await require("audit_export");
      const { createCurrentAuditLogRepository } =
        await import("../database/repositories/factory.js");
      const limit = Math.min(MAX_BATCH, Math.max(1, batchSize ?? 500));
      let offset = 0;
      let exported = 0;
      try {
        for (;;) {
          const rows = await createCurrentAuditLogRepository().listForExport({
            filters: filters ?? {},
            limit,
            offset,
          });
          if (rows.length === 0) break;
          exported += rows.length;
          offset += rows.length;
          yield rows.map(auditEntry);
          if (rows.length < limit) break;
        }
      } finally {
        await audit("audit_export", `exported ${exported} audit log entries`, {
          success: true,
        });
      }
    },
  };
}
