/**
 * ctx.hosts.importMany, importSshConfig, exportMany and registerImportNormalizer.
 *
 * The import and export logic is the same code the host routes run
 * (hosts/import/), so a plugin gets the same validation, defaults, protocol
 * logins and plugin settings. What this file adds is the capability checks,
 * everything else is in hosts/import/host-transfer.ts.
 */

import type {
  PluginHostImportNormalizer,
  PluginHostImportOptions,
  PluginHosts,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { assertCapability, capabilityRefused } from "./permissions.js";
import * as registry from "./registry.js";
import type { DisposableBag } from "./disposables.js";
import { createHostTransfer } from "../hosts/import/host-transfer.js";
import { getErrorMessage } from "../utils/error-message.js";

type AuditFn = (
  action: string,
  details: string,
  outcome: { success: boolean; errorMessage?: string },
) => Promise<void>;

interface Deps {
  manifest: PluginManifest;
  bag?: DisposableBag;
  audit: AuditFn;
}

type ImportApi = Pick<
  PluginHosts,
  "importMany" | "importSshConfig" | "exportMany" | "registerImportNormalizer"
>;

export function createPluginHostImport({
  manifest,
  bag,
  audit,
}: Deps): ImportApi {
  const pluginId = manifest.id;
  const declared = manifest.capabilities;

  const transfer = createHostTransfer({ audit });

  /** The capability check, a refusal audited like a failed run. */
  const allow = async (
    action: string,
    details: string,
    check: () => Promise<void>,
  ) => {
    try {
      await check();
    } catch (error) {
      await audit(action, details, {
        success: false,
        errorMessage: getErrorMessage(error),
      });
      throw error;
    }
  };

  return {
    importMany: async (hosts, options?: PluginHostImportOptions) => {
      const action = "hosts_import";
      await allow(action, "host import", async () => {
        await assertCapability(pluginId, "hosts:write", declared, action);
        if (Array.isArray(options?.credentials) && options.credentials.length) {
          await assertCapability(
            pluginId,
            "credentials:write",
            declared,
            action,
          );
        }
      });
      return transfer.importMany(hosts, options);
    },

    importSshConfig: async (content, options) => {
      const action = "hosts_import_ssh_config";
      await allow(action, "host import", () =>
        assertCapability(pluginId, "hosts:write", declared, action),
      );
      return transfer.importSshConfig(content, options);
    },

    exportMany: async (options) => {
      await allow(
        "export_hosts",
        options?.share === true ? "share export" : "full export",
        () =>
          assertCapability(pluginId, "hosts:export", declared, "hosts_export"),
      );
      return transfer.exportMany(options);
    },

    registerImportNormalizer: (normalizer: PluginHostImportNormalizer) => {
      if (!declared.includes("hosts:write")) {
        throw capabilityRefused(pluginId, "hosts:write");
      }
      // Same key the import path has always read, so the older
      // ctx.registry.provide form keeps working.
      const key = `${pluginId}.hostImportNormalizer`;
      registry.provide(key, normalizer);
      const remove = () => {
        registry.revoke(key, normalizer);
      };
      const drop = bag?.add(remove, "host import normalizer");
      return () => {
        drop?.();
        remove();
      };
    },
  };
}
