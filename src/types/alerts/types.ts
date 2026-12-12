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
] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

/** Mobile channels are only made by the Termix app when it links a phone. */
export const CREATABLE_CHANNEL_TYPES = CHANNEL_TYPES.filter(
  (type) => type !== "mobile",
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
}

export interface ChannelSummary {
  id: number;
  name: string;
  type: ChannelType;
  enabled: boolean;
  createdAt: string;
  /** False when the config could not be read, e.g. still waiting on its upgrade. */
  usable: boolean;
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
  const trimmed = pattern.trim();
  if (!trimmed || trimmed === "*") return true;
  const escaped = trimmed
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`, "i").test(category);
}
