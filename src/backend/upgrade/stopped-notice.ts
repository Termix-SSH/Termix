/**
 * 27.1 left out some things of the old plugins that ran by themselves. A
 * schedule or an alert that stops is easy to miss, so the admins of a server
 * that had one hear about it once, by name.
 */
import { sql } from "drizzle-orm";
import { selectLegacyRows } from "../crypto/migration/raw-rows.js";
import { getErrorMessage } from "../utils/error-message.js";
import { systemLogger } from "../logging/logger.js";
import {
  createCurrentPluginSettingsRepository,
  createCurrentSettingsRepository,
} from "../database/repositories/factory.js";

const TOLD_KEY = "stopped_after_update_notice";
const MAX_NAMES = 10;

/** Alerts an old plugin could send, all off unless someone turned them on. */
const OLD_ALERTS = [
  ["web-endpoint", "alertDown", "web pages that are down"],
  ["proxmox", "alertGuests", "Proxmox guests that stop"],
  ["tailscale", "alertOffline", "Tailscale devices that go offline"],
] as const;

function list(rows: Array<{ name: string }>): string {
  const all = rows.map((row) => row.name);
  const more = all.length - MAX_NAMES;
  const shown = all.slice(0, MAX_NAMES).join(", ");
  return more > 0 ? `${shown} and ${more} more` : shown;
}

async function whatStopped(): Promise<string[]> {
  // A server that never had the plugin has no such table.
  const wakes = await selectLegacyRows<{ name: string }>(
    sql`SELECT COALESCE(NULLIF(h.name, ''), h.ip) AS name FROM p_wake_on_lan_devices d JOIN ssh_data h ON h.id = d.host_id WHERE d.wake_cron <> '' OR d.shutdown_cron <> '' ORDER BY 1`,
  );
  const rules = (
    await selectLegacyRows<{ name: string; enabled: unknown }>(
      sql`SELECT name, enabled FROM p_session_recording_rules ORDER BY name`,
    )
  ).filter((rule) => Boolean(rule.enabled));
  const settings = createCurrentPluginSettingsRepository();
  const alerts: string[] = [];
  for (const [plugin, key, label] of OLD_ALERTS) {
    const rows = (
      await Promise.all(
        (["admin", "user"] as const).map((scope) =>
          settings.listByKey(plugin, scope, key),
        ),
      )
    ).flat();
    if (rows.some((row) => row.value === "true")) alerts.push(label);
  }
  return [
    ...(wakes.length > 0
      ? [`Wake and shutdown schedules no longer run: ${list(wakes)}.`]
      : []),
    ...(rules.length > 0
      ? [`Command rules for recordings no longer run: ${list(rules)}.`]
      : []),
    ...(alerts.length > 0
      ? [
          `There are no alerts anymore for ${alerts.join(", ")}. A rule for hosts that go offline can take their place.`,
        ]
      : []),
  ];
}

/** Called after a good start, when alerts work. */
export async function tellAdminsWhatStopped(): Promise<void> {
  try {
    const settings = createCurrentSettingsRepository();
    if (await settings.get(TOLD_KEY)) return;
    const lines = await whatStopped();
    if (lines.length === 0) {
      await settings.set(TOLD_KEY, "true");
      return;
    }
    const { sendCoreAlert } = await import("../notify/core-notify.js");
    const told = await sendCoreAlert({
      title: "Some things stopped with the update",
      body: lines.join("\n"),
      severity: "warning",
      category: "termix.stopped_after_update",
      dedupeKey: "stopped-after-update",
      audience: "admins",
    });
    if (told > 0) await settings.set(TOLD_KEY, "true");
  } catch (error) {
    systemLogger.warn("Could not tell the admins what stopped", {
      operation: "stopped_after_update_notice",
      error: getErrorMessage(error),
    });
  }
}
