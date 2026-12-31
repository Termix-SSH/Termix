import { createCurrentUserPreferenceRepository } from "../database/repositories/factory.js";
import {
  formatWith,
  intlLocale,
  parseDateFormat,
} from "../../types/date-format.js";

/** Writes a moment the way one person reads it, with the zone shown. */
export type PersonTime = (at: Date) => string;

/** Their picked zone, else the one their device last reported, else UTC. */
export async function personTime(userId: string): Promise<PersonTime> {
  let saved: { dateFormat?: string | null; language?: string | null } | null =
    null;
  try {
    saved = await createCurrentUserPreferenceRepository().findByUserId(userId);
  } catch {
    // Automatic.
  }
  const prefs = parseDateFormat(saved?.dateFormat);
  const context = {
    locale: intlLocale(saved?.language),
    prefs,
    zone: prefs.seenZone ?? "UTC",
  };
  return (at) => formatWith(context, at, { month: "short" }, { zone: true });
}
