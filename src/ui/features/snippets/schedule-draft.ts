import type {
  ScheduleRepeat,
  ScheduleTarget,
} from "../../../types/snippets/schedules.js";

export type Kind = ScheduleRepeat["kind"];

/** The repeat fields as typed. Every kind keeps its own. */
export interface RepeatDraft {
  kind: Kind;
  minutes: string;
  minute: string;
  time: string;
  days: number[];
  line: string;
}

/** The chosen target. Every type keeps its own. */
export interface TargetDraft {
  type: ScheduleTarget["type"];
  hostIds: number[];
  folder: string;
  tag: string;
}

const two = (value: number) => String(value).padStart(2, "0");

export function repeatDraft(repeat: ScheduleRepeat | undefined): RepeatDraft {
  const draft: RepeatDraft = {
    kind: repeat?.kind ?? "daily",
    minutes: "15",
    minute: "0",
    time: "03:00",
    days: [1],
    line: "",
  };
  if (repeat?.kind === "every") draft.minutes = String(repeat.minutes);
  if (repeat?.kind === "hourly") draft.minute = String(repeat.minute);
  if (repeat?.kind === "daily" || repeat?.kind === "weekly") {
    draft.time = `${two(repeat.hour)}:${two(repeat.minute)}`;
  }
  if (repeat?.kind === "weekly") draft.days = repeat.days;
  if (repeat?.kind === "cron") draft.line = repeat.line;
  return draft;
}

export function toRepeat(draft: RepeatDraft): ScheduleRepeat {
  const { kind, days } = draft;
  const [hour, minute] = draft.time.split(":").map(Number);
  if (kind === "every") return { kind, minutes: Number(draft.minutes) };
  if (kind === "hourly") return { kind, minute: Number(draft.minute) };
  if (kind === "daily") return { kind, hour, minute };
  if (kind === "weekly") return { kind, days, hour, minute };
  return { kind, line: draft.line.trim() };
}

export function targetDraft(target: ScheduleTarget | undefined): TargetDraft {
  return {
    type: target?.type ?? "hosts",
    hostIds: target?.type === "hosts" ? target.hostIds : [],
    folder: target?.type === "folder" ? target.folder : "",
    tag: target?.type === "tag" ? target.tag : "",
  };
}

export function toTarget(draft: TargetDraft): ScheduleTarget {
  const { type, hostIds, folder, tag } = draft;
  if (type === "folder") return { type, folder };
  if (type === "tag") return { type, tag };
  return { type, hostIds };
}

/** A folder and every folder above it, from "a / b". */
export function withParents(folder: string): string[] {
  const parts = folder.split(" / ");
  return parts.map((_, index) => parts.slice(0, index + 1).join(" / "));
}

interface Host {
  id: number | string;
  folder?: string | null;
  tags?: string[] | null;
}

/** The hosts a target means today. */
export function targetHostIds(
  draft: TargetDraft,
  hosts: Host[],
): (number | string)[] {
  if (draft.type === "hosts") return draft.hostIds;
  return hosts
    .filter((host) =>
      draft.type === "tag"
        ? host.tags?.includes(draft.tag)
        : !!host.folder && withParents(host.folder).includes(draft.folder),
    )
    .map((host) => host.id);
}

/** The key of the text that says what is still missing, or null. */
export function missingPart(
  repeat: RepeatDraft,
  target: TargetDraft,
  inputKeys: string[],
  values: Record<string, string>,
): string | null {
  if (target.type === "hosts" && target.hostIds.length === 0) {
    return "schedule.pickHosts";
  }
  if (target.type === "folder" && !target.folder) return "schedule.folder";
  if (target.type === "tag" && !target.tag) return "schedule.tag";
  if (repeat.kind === "weekly" && repeat.days.length === 0) {
    return "schedule.pickDay";
  }
  if (inputKeys.some((key) => !values[key]?.trim())) {
    return "schedule.fillInputs";
  }
  return null;
}
