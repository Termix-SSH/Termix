import { formatDate } from "@/lib/format";
import type { WeeklyWindow } from "@/types/alerts/types";

/** "Sunday" in the user's language; 0 is Sunday. */
export function dayName(
  day: number,
  language: string,
  width: "short" | "long" = "short",
): string {
  return formatDate(Date.UTC(1970, 0, 4 + day), {
    weekday: width,
    day: false,
    month: null,
    year: false,
    timeZone: "UTC",
  });
}

/** "Sun, Sat 02:00 to 04:00" */
export function windowText(
  window: WeeklyWindow,
  language: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const days =
    window.days.length === 7
      ? t("schedule.everyDay")
      : window.days.map((day) => dayName(day, language)).join(", ");
  return t("schedule.window", { days, from: window.from, to: window.to });
}
