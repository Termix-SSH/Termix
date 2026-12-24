import { formatClock } from "@/lib/format";
import type {
  ScheduleRepeat,
  ScheduleTarget,
} from "../../../types/snippets/schedules.js";

type Translate = (key: string, values?: Record<string, unknown>) => string;

const two = (value: number) => String(value).padStart(2, "0");

export function repeatText(repeat: ScheduleRepeat, t: Translate): string {
  if (repeat.kind === "every") {
    return t("schedule.everyText", { count: repeat.minutes });
  }
  if (repeat.kind === "hourly") {
    return t("schedule.hourlyText", { minute: two(repeat.minute) });
  }
  if (repeat.kind === "cron") {
    return t("schedule.cronText", { line: repeat.line });
  }
  const time = formatClock(repeat.hour, repeat.minute);
  if (repeat.kind === "daily") return t("schedule.dailyText", { time });
  const days = repeat.days.map((day) => t(`schedule.day.${day}`)).join(", ");
  return t("schedule.weeklyText", { days, time });
}

export function targetText(target: ScheduleTarget, t: Translate): string {
  if (target.type === "folder") {
    return t("schedule.onFolder", { name: target.folder });
  }
  if (target.type === "tag") return t("schedule.onTag", { name: target.tag });
  return t("schedule.onHosts", { count: target.hostIds.length });
}
