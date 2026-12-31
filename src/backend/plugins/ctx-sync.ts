import type {
  PluginSync,
  PluginSyncHost,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { createSyncHost } from "../sync/host.js";
import { provideSync } from "../sync/provider.js";
import type { DisposableBag } from "./disposables.js";
import { capabilityRefused } from "./permissions.js";
import * as syncRegistry from "./sync-registry.js";

export function createPluginSync(
  manifest: PluginManifest,
  bag: DisposableBag,
): PluginSync {
  const pluginId = manifest.id;
  let syncHost: PluginSyncHost | undefined;
  const api: PluginSync = {
    registerEntity: (entity) => {
      const dispose = syncRegistry.registerEntity(pluginId, entity);
      bag.add(dispose, `sync entity ${entity.type}`);
    },
    provide: (provider) => {
      if (!manifest.capabilities.includes("sync:provide")) {
        throw capabilityRefused(pluginId, "sync:provide");
      }
      const remove = provideSync(pluginId, provider);
      const drop = bag.add(remove, "sync provider");
      return () => {
        drop();
        remove();
      };
    },
  } as PluginSync;
  // Not enumerable, so tools that walk the context do not trip the check.
  Object.defineProperty(api, "host", {
    enumerable: false,
    get() {
      if (!manifest.capabilities.includes("sync:provide")) {
        throw capabilityRefused(pluginId, "sync:provide");
      }
      return (syncHost ??= createSyncHost());
    },
  });
  return api;
}
