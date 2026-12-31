/**
 * Host metrics had its own 12 or 24 hour setting in 26.12. A person who
 * picked one keeps it in the one date and time setting, unless they have
 * already used that.
 */
import { parseDateFormat } from "../../types/date-format.js";
import {
  createCurrentPluginSettingsRepository,
  createCurrentUserPreferenceRepository,
} from "../database/repositories/factory.js";

export async function runClockFormatMigration(): Promise<number> {
  const preferences = createCurrentUserPreferenceRepository();
  let moved = 0;
  for (const row of await createCurrentPluginSettingsRepository().listByKey(
    "host-metrics",
    "user",
    "clockFormat",
  )) {
    const hour = row.value?.replaceAll('"', "");
    if (!row.scopeId || (hour !== "12" && hour !== "24")) continue;
    const saved = await preferences.findByUserId(row.scopeId);
    if (saved?.dateFormat) continue;
    await preferences.upsert(row.scopeId, {
      dateFormat: JSON.stringify(parseDateFormat({ hour })),
    });
    moved++;
  }
  return moved;
}
