import {
  CORE_NAMESPACE,
  defaultValuesEqual,
  parseDefaultOverrides,
  type DefaultOverrides,
} from "../../../types/host-defaults.js";
import { isRecord } from "../../utils/values.js";
import { coreCatalogEntries, isDefaultableField } from "../defaults/catalog.js";
import { levelsForHost } from "../defaults/levels.js";
import { resolveForHost } from "../defaults/materialize.js";
import { recompute } from "../defaults/recompute.js";
import { effectiveFolderPath } from "../defaults/resolve.js";
import { loadDefaultsContext } from "../defaults/write-rules.js";
import { readHostForUser } from "../host-reads.js";
import { hostSettingsPlugins } from "../host-settings-plugins.js";
import { declaredFields } from "../../plugins/settings.js";
import { cleanSetup, type TemplateSetup } from "./setup.js";

/** Body fields a core default sets. The rest sit in sshOptions by their key. */
const DEFAULT_FIELDS: Record<string, readonly string[]> = {
  username: ["username"],
  sshPort: ["sshPort"],
  auth: ["authType", "credentialId", "overrideCredentialUsername"],
  forceKeyboardInteractive: ["forceKeyboardInteractive"],
  socks5: [
    "useSocks5",
    "socks5Host",
    "socks5Port",
    "socks5Username",
    "socks5ProxyChain",
  ],
  jumpHosts: ["jumpHosts"],
  portKnockSequence: ["portKnockSequence"],
  careful: ["careful"],
  statusCheckEnabled: ["statusCheckEnabled"],
  statusCheckInterval: ["statusCheckInterval"],
};

function dropCoreDefault(setup: TemplateSetup, key: string): void {
  for (const field of DEFAULT_FIELDS[key] ?? []) delete setup[field];
  // An SSH host dials `port`, which is its SSH port.
  if (key === "sshPort" && (setup.connectionType ?? "ssh") === "ssh") {
    delete setup.port;
  }
  if (!isRecord(setup.sshOptions)) return;
  if (key === "auth") {
    delete setup.sshOptions.agentSocketPath;
    delete setup.sshOptions.agentIdentity;
  } else if (!DEFAULT_FIELDS[key]) {
    delete setup.sshOptions[key];
  }
}

function dropPluginDefaults(
  setup: TemplateSetup,
  overrides: DefaultOverrides,
): void {
  if (!isRecord(setup.pluginSettings)) return;
  for (const manifest of hostSettingsPlugins()) {
    const values = setup.pluginSettings[manifest.id];
    if (!isRecord(values)) continue;
    for (const field of declaredFields(manifest, "host")) {
      // One no default can set is left out while it is still what it ships as.
      const unset = isDefaultableField(field)
        ? !overrides[manifest.id]?.includes(field.key)
        : defaultValuesEqual(values[field.key], field.default);
      if (unset) delete values[field.key];
    }
    if (Object.keys(values).length === 0) {
      delete setup.pluginSettings[manifest.id];
    }
  }
}

async function readOwnHost(userId: string, hostId: number) {
  const host = await readHostForUser(userId, String(hostId));
  return host && !(host as Record<string, unknown>).isShared
    ? (host as Record<string, unknown>)
    : null;
}

/**
 * The setup of a host the user owns, or null when they own no such host. What
 * follows a default is left out, so a host made from it follows the defaults
 * of the place it goes. A value no default covers stays in.
 */
export async function buildTemplateSetup(
  userId: string,
  hostId: number,
): Promise<TemplateSetup | null> {
  let host = await readOwnHost(userId, hostId);
  if (!host) return null;
  if (!parseDefaultOverrides(host.defaultOverrides)?.[CORE_NAMESPACE]) {
    // A host from before defaults: work out what it sets itself first.
    await recompute({ hostIds: [hostId] });
    host = await readOwnHost(userId, hostId);
  }
  const setup = cleanSetup(host);
  if (!setup) return null;
  if (!setup.parentHostId) delete setup.parentHostId;
  if (setup.authType !== "credential") delete setup.credentialId;

  const overrides = parseDefaultOverrides(setup.defaultOverrides) ?? {};
  const { index, placement } = await loadDefaultsContext(userId);
  const levels = levelsForHost(
    index,
    userId,
    effectiveFolderPath(hostId, placement),
  );
  for (const info of coreCatalogEntries()) {
    if (overrides[CORE_NAMESPACE]?.includes(info.key)) continue;
    if (resolveForHost(info, levels, hostId)) dropCoreDefault(setup, info.key);
  }
  dropPluginDefaults(setup, overrides);
  return setup;
}
