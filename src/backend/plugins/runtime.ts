/** The one plugin loader, and what core asks it. */

import {
  setPluginEnabledCheck,
  setPluginInstalledCheck,
  setPluginWakeHook,
  unregisterPluginHttp,
} from "./http.js";
import { setKeybindingActionSource } from "../preferences/keybinding-validation.js";
import { setHostProtocolSource } from "../hosts/protocol-auth/registry.js";
import { setSecretResolverOwnerSource } from "../hosts/connect/secret-resolver-registry.js";
import { setPluginStartupWaiter } from "../hosts/connect/plugin-startup.js";
import { setSshAuthTypeOwnerSource } from "../hosts/connect/auth-provider-registry.js";
import { setPluginImpersonationCheck } from "../auth/admin-impersonation.js";
import { PluginLoader, type FeatureStarter } from "./loader.js";
import { pluginLogger } from "../logging/logger.js";
import { safeModeOn } from "./safe-mode.js";
import { setLoadedPlugins, type LoadedPlugin } from "./loaded.js";

let loader: PluginLoader | null = null;

/** Plugins the server starts on boot, known once startup picks them. */
let startupCandidates: Set<string> | null = null;

let startupDone = false;

const STARTUP_WAIT_MS = 30_000;

/** Whether a plugin is on its way up: activating, or due to start on boot. */
function pluginStarting(pluginId: string): boolean {
  const plugin = loader?.get(pluginId);
  if (!plugin) return false;
  if (plugin.state === "activating") return true;
  return (
    plugin.state === "loaded" &&
    !startupDone &&
    (startupCandidates === null || startupCandidates.has(pluginId))
  );
}

/**
 * A plugin that tripped the error budget is off until an admin retries it or
 * the server restarts, so it has to look off everywhere: no routes and greyed
 * permissions.
 */
async function handlePluginFailed(plugin: LoadedPlugin): Promise<void> {
  unregisterPluginHttp(plugin.id);
  try {
    if (plugin.manifest.contributes?.permissions?.length) {
      const { markPluginPermissionsDisabled } =
        await import("../rbac/permission-catalog.js");
      markPluginPermissionsDisabled(plugin.id);
    }
    await persistRuntimeState([plugin]);
  } catch (error) {
    pluginLogger.error(
      `Could not record that plugin ${plugin.id} failed`,
      error,
      { operation: "plugin_runtime" },
    );
  }
}

/** The plugins the boot is about to start. */
export function noteStartup(candidates: string[]): void {
  startupCandidates = new Set(candidates);
}

export function noteStartupDone(): void {
  startupDone = true;
}

const LOGIN_RULES = "login-security";

/**
 * Whether the built-in login rules are in place, waiting for a server that is
 * still starting. Safe mode lets an admin in to repair a server where they
 * can't start.
 */
export async function loginRulesStarted(): Promise<boolean> {
  const active = () => loader?.get(LOGIN_RULES)?.state === "active";
  const deadline = Date.now() + STARTUP_WAIT_MS;
  while (!active() && !startupDone && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return active() || safeModeOn();
}

const LOGIN_FEATURES = ["sso", "ldap", "totp", "webauthn"];
const LOGIN_FEATURES_WAIT_MS = 10_000;

/** So a login page opened right after a restart lists every way to sign in. */
export async function loginFeaturesStarted(): Promise<void> {
  const waiting = () =>
    !startupDone &&
    LOGIN_FEATURES.some((id) => !loader?.get(id) || pluginStarting(id));
  const deadline = Date.now() + LOGIN_FEATURES_WAIT_MS;
  while (waiting() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

let startFeature: FeatureStarter = async (manifest) => {
  throw new Error(`Nothing starts built-in features, asked for ${manifest.id}`);
};

/** Features sit above the runtime, so the boot hands their starter in. */
export function setFeatureStarter(starter: FeatureStarter): void {
  startFeature = starter;
}

export function getPluginRuntime(): { loader: PluginLoader } {
  if (!loader) {
    loader = new PluginLoader({
      onFailed: (plugin) => void handlePluginFailed(plugin),
      isStarting: pluginStarting,
      startFeature: (manifest) => startFeature(manifest),
    });
    setLoadedPlugins(loader);
    // The 503-while-disabled answer comes from here rather than from the
    // router being torn down, so a request that arrives mid-disable gets a
    // truthful status instead of a 404.
    setPluginEnabledCheck(
      (pluginId) => loader?.get(pluginId)?.state === "active",
    );
    setPluginInstalledCheck((pluginId) => !!loader?.get(pluginId));
    // A host's login waits for the plugin that provides it to finish starting.
    setPluginStartupWaiter(async (pluginId) => {
      const deadline = Date.now() + STARTUP_WAIT_MS;
      while (pluginStarting(pluginId) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    });
    // A plugin process that starts on first use is started by the request.
    setPluginWakeHook(async (pluginId) => {
      const plugin = loader?.get(pluginId);
      if (plugin?.state !== "active") return false;
      if (!plugin.sandboxed) return true;
      const { getPluginRunner } = await import("./sandbox/runner.js");
      return (await getPluginRunner()).wake(pluginId);
    });
    // An admin acting for another user reaches only the plugins that opted in.
    setPluginImpersonationCheck((pluginId) => {
      const plugin = loader?.get(pluginId);
      return (
        plugin?.state === "active" &&
        plugin.manifest.contributes?.http?.adminImpersonation === true
      );
    });
    // Saved keybindings are checked against every installed plugin's
    // declarations, so a binding keeps validating while its plugin is off.
    setKeybindingActionSource(() =>
      (loader?.list() ?? []).flatMap((plugin) =>
        (plugin.manifest.contributes?.keybindingActions ?? []).map(
          (action) => ({ ...action, pluginId: plugin.id }),
        ),
      ),
    );
    // Protocol logins stay readable, shareable and syncable while their
    // plugin is off.
    setHostProtocolSource(() =>
      (loader?.list() ?? []).flatMap((plugin) =>
        (plugin.manifest.contributes?.protocols ?? []).map((protocol) => ({
          ...protocol,
          pluginId: plugin.id,
          pluginName: plugin.manifest.name,
        })),
      ),
    );
    // Lets a host whose auth type belongs to a disabled plugin name it.
    setSshAuthTypeOwnerSource(() =>
      (loader?.list() ?? []).flatMap((plugin) =>
        (plugin.manifest.contributes?.auth?.sshAuthTypes ?? []).map((type) => ({
          type,
          pluginId: plugin.id,
          pluginName: plugin.manifest.name,
        })),
      ),
    );
    // Lets a secret reference whose scheme belongs to a disabled plugin name it.
    setSecretResolverOwnerSource(() =>
      (loader?.list() ?? []).flatMap((plugin) =>
        (plugin.manifest.contributes?.auth?.secretSchemes ?? []).map(
          (scheme) => ({
            scheme,
            pluginId: plugin.id,
            pluginName: plugin.manifest.name,
          }),
        ),
      ),
    );
  }
  return { loader };
}

/** Mirrors loader state into the database so the admin API can report it. */
export async function persistRuntimeState(
  loaded: LoadedPlugin[],
): Promise<void> {
  const { createCurrentPluginRepository } =
    await import("../database/repositories/factory.js");
  const repository = createCurrentPluginRepository();
  const records = new Map(
    (await repository.listAll()).map((record) => [record.id, record]),
  );

  for (const plugin of loaded) {
    const record = records.get(plugin.id);
    try {
      if (plugin.state === "blocked" || plugin.state === "failed") {
        await repository.update(plugin.id, {
          state: plugin.state,
          lastError: plugin.lastError,
        });
      } else if (
        plugin.state === "active" &&
        record &&
        record.state !== "enabled"
      ) {
        await repository.update(plugin.id, {
          state: "enabled",
          lastError: null,
        });
      }
    } catch {
      // Reporting state must never stop the boot.
    }
  }
}

export async function shutdownPlugins(): Promise<void> {
  if (!loader) return;
  for (const plugin of loader.list()) unregisterPluginHttp(plugin.id);
  await loader.shutdown();
}

/** Test seam. */
export function resetPluginRuntime(): void {
  loader = null;
  setLoadedPlugins(null);
}
