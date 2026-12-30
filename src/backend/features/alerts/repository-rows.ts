import {
  isSeverity,
  type AlertItem,
  type AlertLink,
  type AlertRule,
  type DeliveryResult,
} from "../../../types/alerts/types.js";

/** The stored rows of the alert tables and how they read back. */

export interface ChannelRow {
  id: number;
  userId: string;
  name: string;
  type: string;
  config: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  quiet: string | null;
  summary: string | null;
  lastSummaryAt: string | null;
}

export interface ItemRow {
  id: number;
  userId: string;
  source: string;
  category: string;
  severity: string;
  title: string;
  body: string | null;
  link: string | null;
  context: string | null;
  dedupeKey: string | null;
  deliveries: string | null;
  readAt: string | null;
  createdAt: string;
  muted: boolean;
  problemKey: string | null;
  resolved: boolean;
}

export interface RuleRow {
  id: number;
  userId: string;
  name: string;
  pattern: string;
  minSeverity: string;
  channelIds: string;
  enabled: boolean;
  createdAt: string;
  repeatMinutes: number;
  repeatCount: number;
  escalateChannelId: number | null;
}

export interface DismissedRow {
  id: number;
  userId: string;
  alertId: string;
  dismissedAt: string;
}

export function parseJson<T>(value: unknown): T | null {
  if (typeof value !== "string" || !value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

export function toItem(
  row: Omit<ItemRow, "userId" | "dedupeKey" | "problemKey" | "resolved">,
): AlertItem {
  return {
    id: Number(row.id),
    source: row.source,
    category: row.category,
    severity: isSeverity(row.severity) ? row.severity : "info",
    title: row.title,
    body: row.body ?? null,
    link: parseJson<AlertLink>(row.link),
    context: parseJson<Record<string, unknown>>(row.context),
    deliveries: parseJson<DeliveryResult[]>(row.deliveries),
    readAt: row.readAt ?? null,
    createdAt: String(row.createdAt),
    muted: !!row.muted,
  };
}

export function toRule(row: RuleRow): AlertRule {
  const channelIds = parseJson<unknown[]>(row.channelIds) ?? [];
  return {
    id: Number(row.id),
    name: row.name,
    match: row.pattern,
    minSeverity: isSeverity(row.minSeverity) ? row.minSeverity : "warning",
    channelIds: channelIds.map(Number).filter(Number.isInteger),
    enabled: !!row.enabled,
    repeatMinutes: Number(row.repeatMinutes) || 0,
    repeatCount: Number(row.repeatCount) || 0,
    escalateChannelId:
      row.escalateChannelId == null ? null : Number(row.escalateChannelId),
  };
}
