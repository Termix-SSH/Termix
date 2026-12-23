/**
 * 27.1 runs every remote desktop session itself, so guacd is gone. Its old
 * settings stay in the database unread. Admins who had guacd set hear once
 * that its container can go, and that a host with a guacd of its own is now
 * dialed by Termix.
 */
import { getErrorMessage } from "../utils/error-message.js";
import { systemLogger } from "../logging/logger.js";
import { retiredEnvSet } from "../server/retired-env.js";

const PLUGIN_ID = "remote-desktop";
const TOLD_KEY = "guacd_retired_notice";

async function savedSettings() {
  const { createCurrentPluginSettingsRepository } =
    await import("../database/repositories/factory.js");
  const repository = createCurrentPluginSettingsRepository();
  return async (key: string): Promise<unknown> => {
    const row = await repository.get(PLUGIN_ID, "admin", null, key);
    try {
      return row?.value ? JSON.parse(row.value) : undefined;
    } catch {
      return undefined;
    }
  };
}

/** What guacd was still set up for. Null when it never was. */
async function guacdUse(
  env: NodeJS.ProcessEnv,
): Promise<{ hosts: number[] } | null> {
  const read = await savedSettings();
  const perHost = await read("hostGuacd");
  const hosts = Object.keys(
    perHost && typeof perHost === "object" ? perHost : {},
  )
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  const url = await read("guacdUrl");
  // Asking for the built in engine by name is not using guacd.
  const variables = retiredEnvSet(env).filter(
    (name) =>
      name.startsWith("GUACD_") ||
      (name === "REMOTE_DESKTOP_ENGINE" &&
        env[name]?.trim().toLowerCase() === "guacd"),
  );
  const used =
    (await read("useGuacd")) === true ||
    (typeof url === "string" && url.trim() !== "") ||
    hosts.length > 0 ||
    variables.length > 0;
  return used ? { hosts } : null;
}

async function hostNames(ids: number[]): Promise<string[]> {
  const { createCurrentHostRepository } =
    await import("../database/repositories/factory.js");
  const repository = createCurrentHostRepository();
  const names: string[] = [];
  for (const id of ids) {
    const host = await repository.findById(id);
    if (host) names.push(host.name || host.ip || `#${id}`);
  }
  return names;
}

const MAX_NAMES = 10;

/** Tells the admins once. Called after a good start, when alerts work. */
export async function tellAdminsGuacdIsGone(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  try {
    const { createCurrentSettingsRepository } =
      await import("../database/repositories/factory.js");
    const settings = createCurrentSettingsRepository();
    if (await settings.get(TOLD_KEY)) return;
    const use = await guacdUse(env);
    if (!use) return;

    const names = await hostNames(use.hosts);
    const listed = names.slice(0, MAX_NAMES).join(", ");
    const more = names.length - MAX_NAMES;
    const { sendCoreAlert } = await import("../notify/core-notify.js");
    const told = await sendCoreAlert({
      title: "The guacd container is no longer used",
      body: [
        "Termix now runs every remote desktop session itself, so you can remove guacd.",
        ...(names.length > 0
          ? [
              `These hosts had a guacd of their own and are now reached from Termix: ${listed}${more > 0 ? ` and ${more} more` : ""}. If one does not connect, give it a jump host.`,
            ]
          : []),
      ].join(" "),
      severity: "info",
      category: "termix.guacd_retired",
      dedupeKey: "guacd-retired",
      audience: "admins",
    });
    if (told > 0) await settings.set(TOLD_KEY, "true");
  } catch (error) {
    systemLogger.warn("Could not tell the admins that guacd is not used", {
      operation: "guacd_retired_notice",
      error: getErrorMessage(error),
    });
  }
}
