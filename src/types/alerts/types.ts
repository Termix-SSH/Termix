export const CHANNEL_TYPES = [
  "webhook",
  "ntfy",
  "discord",
  "telegram",
  "slack",
  "teams",
  "gotify",
  "pushover",
  "matrix",
  "email",
  "mobile",
  "webpush",
] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

/**
 * Made by linking a phone or turning on alerts in a browser, never typed in.
 */
export const LINKED_CHANNEL_TYPES: readonly ChannelType[] = [
  "mobile",
  "webpush",
];

export const CREATABLE_CHANNEL_TYPES = CHANNEL_TYPES.filter(
  (type) => !LINKED_CHANNEL_TYPES.includes(type),
);

export const PUSH_PLATFORMS = ["ios", "android"] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

/** A phone linked through the Termix app. The push token never leaves the server. */
export interface MobileDevice {
  installId: string;
  channelId: number;
  name: string;
  platform: PushPlatform;
  enabled: boolean;
  minSeverity: Severity;
}

/** A browser that gets alerts. Its push address never leaves the server. */
export interface BrowserPush {
  installId: string;
  channelId: number;
  name: string;
  enabled: boolean;
  minSeverity: Severity;
  /** The push says only that there is a new alert. */
  hideContent: boolean;
}

export const SEVERITIES = ["info", "success", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Where a Termix announcement comes from in the inbox. */
export const ANNOUNCEMENT_SOURCE = "termix";

export interface AlertLink {
  tab?: string;
  url?: string;
}

export interface DeliveryResult {
  channelId: number;
  name: string;
  ok: boolean;
  error?: string;
  /** Failed in a way that will be tried again. */
  retry?: boolean;
}

export interface AlertItem {
  id: number;
  source: string;
  category: string;
  severity: Severity;
  title: string;
  body: string | null;
  link: AlertLink | null;
  context: Record<string, unknown> | null;
  deliveries: DeliveryResult[] | null;
  readAt: string | null;
  createdAt: string;
  /** Came during a maintenance window, so nothing was sent. */
  muted?: boolean;
}

/** A time of day range in a time zone, on the days it starts. */
export interface WeeklyWindow {
  /** 0 (Sunday) to 6. */
  days: number[];
  /** "HH:MM" */
  from: string;
  to: string;
  zone: string;
}

/** A summary instead of single messages. */
export interface SummarySettings {
  every: "daily" | "weekly";
  /** Weekly: 0 (Sunday) to 6. */
  day: number;
  /** "HH:MM" */
  time: string;
  zone: string;
  /** Serious alerts are still sent right away. */
  urgent: boolean;
  /** Send one even with nothing to say. */
  sendEmpty: boolean;
}

/** Mutes alerts for a host, or every host in a folder, for everyone. */
export interface MaintenanceWindow {
  id: number;
  hostId: number | null;
  folder: string | null;
  reason: string | null;
  /** Once: ISO start and end. */
  startsAt: string | null;
  endsAt: string | null;
  /** Repeating. */
  repeat: WeeklyWindow | null;
  /** Who made it. */
  createdBy: string;
  createdAt: string;
  /** Muting right now. */
  active: boolean;
  /** When the current mute ends. */
  until: string | null;
  /** Whether the caller may remove it. */
  canRemove?: boolean;
}

/** A host that is muted now, shown on the host itself. */
export interface MutedHost {
  hostId: number;
  windowId: number;
  until: string;
  by: string;
  reason: string | null;
}

export interface ChannelSummary {
  id: number;
  name: string;
  type: ChannelType;
  enabled: boolean;
  createdAt: string;
  /** False when the config could not be read, e.g. still waiting on its upgrade. */
  usable: boolean;
  quiet: WeeklyWindow | null;
  summary: SummarySettings | null;
}

export interface ChannelDetail extends ChannelSummary {
  config: Record<string, unknown>;
  /** Secret fields with a saved value. The browser never gets the value. */
  saved?: string[];
  /** Safe hints for saved fields, like a saved URL's origin. */
  hints?: Record<string, string>;
}

export interface AlertRule {
  id: number;
  name: string;
  match: string;
  minSeverity: Severity;
  channelIds: number[];
  enabled: boolean;
  /** Repeat this often until read. 0 is off. */
  repeatMinutes: number;
  repeatCount: number;
  /** Where it goes if still unread after the repeats. */
  escalateChannelId: number | null;
}

export interface AlertsMeta {
  emailAvailable: boolean;
  channelTypes: ChannelType[];
}

const RANK: Record<Severity, number> = {
  info: 0,
  success: 0,
  warning: 1,
  critical: 2,
};

export function isSeverity(value: unknown): value is Severity {
  return (
    typeof value === "string" &&
    (SEVERITIES as readonly string[]).includes(value)
  );
}

export function severityRank(severity: Severity): number {
  return RANK[severity];
}

/** Whether a category pattern ("*", "automations.*", "docker.container_problem") covers a category. */
export function matchesCategory(pattern: string, category: string): boolean {
  const trimmed = pattern.trim().toLowerCase();
  if (!trimmed || trimmed === "*") return true;
  const text = category.toLowerCase();
  const parts = trimmed.split("*");
  if (parts.length === 1) return text === trimmed;
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (!text.startsWith(first) || !text.endsWith(last)) return false;
  // Each middle part at its first place. A regex here could take forever.
  let at = first.length;
  for (const part of parts.slice(1, -1)) {
    const found = text.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return at <= text.length - last.length;
}
