/**
 * What happens to an alert when maintenance, quiet hours, summaries and
 * repeats meet. They apply in that order.
 */

import type {
  Severity,
  SummarySettings,
  WeeklyWindow,
} from "../../../types/alerts/types.js";
import { daily, nextRun, weekly, type Timing } from "../../schedule/timing.js";
import { inWindow } from "./windows.js";

export interface RouteChannel {
  id: number;
  quiet: WeeklyWindow | null;
  summary: SummarySettings | null;
}

interface RepeatRule {
  channelIds: number[];
  repeatMinutes: number;
  repeatCount: number;
  escalateChannelId: number | null;
}

/** What is still to come for an alert nobody has read. */
export interface Followup {
  channelIds: number[];
  escalateChannelId: number | null;
  everyMinutes: number;
  /** Repeats left before the escalation. */
  remaining: number;
}

export interface RouteInput {
  now: number;
  /** A new alert, a repeat of one already sent, or its escalation. */
  step: "new" | "repeat" | "escalate";
  severity: Severity;
  /** The host is in maintenance. */
  muted: boolean;
  /** The channels this step would send to. */
  channels: RouteChannel[];
  /** The rules that matched a new alert. */
  rules?: RepeatRule[];
}

export interface Route {
  muted: boolean;
  /** Sent now. */
  send: number[];
  /** Held until quiet hours end. */
  quiet: number[];
  /** Held for the channel's summary. */
  summary: number[];
  followups: Followup[];
}

export function routeAlert(input: RouteInput): Route {
  const route: Route = {
    muted: input.muted,
    send: [],
    quiet: [],
    summary: [],
    followups: [],
  };
  if (input.muted) return route;

  const serious = input.severity === "critical";
  for (const channel of input.channels) {
    if (!serious && channel.quiet && inWindow(channel.quiet, input.now)) {
      route.quiet.push(channel.id);
    } else if (
      // A repeat or escalation means nobody has seen it, so it goes now.
      input.step === "new" &&
      channel.summary &&
      !(serious && channel.summary.urgent)
    ) {
      route.summary.push(channel.id);
    } else {
      route.send.push(channel.id);
    }
  }

  if (input.step !== "new") return route;
  for (const rule of input.rules ?? []) {
    if (rule.repeatMinutes <= 0) continue;
    // A channel in quiet hours repeats once they are over.
    const sent = rule.channelIds.filter(
      (id) => route.send.includes(id) || route.quiet.includes(id),
    );
    // Its channels all left it for a summary, so there is nothing to repeat.
    if (rule.channelIds.length && !sent.length) continue;
    const remaining = sent.length ? rule.repeatCount : 0;
    if (!remaining && rule.escalateChannelId === null) continue;
    route.followups.push({
      channelIds: sent,
      escalateChannelId: rule.escalateChannelId,
      everyMinutes: rule.repeatMinutes,
      remaining,
    });
  }
  return route;
}

export function followupStep(followup: Followup): "repeat" | "escalate" | null {
  if (followup.remaining > 0 && followup.channelIds.length) return "repeat";
  return followup.escalateChannelId === null ? null : "escalate";
}

/** How long to wait before looking again when nothing may be sent. */
const RECHECK_MINUTES = 5;

/**
 * Moves a due follow up on, given where its step may go now. A null `next`
 * means it is finished.
 */
export function advanceFollowup(
  followup: Followup,
  route: Route,
  now: number,
): { send: number[]; next: (Followup & { nextAt: number }) | null } {
  const step = followupStep(followup);
  if (!step) return { send: [], next: null };
  if (route.muted || (!route.send.length && route.quiet.length)) {
    const wait = Math.min(followup.everyMinutes, RECHECK_MINUTES);
    return { send: [], next: { ...followup, nextAt: now + wait * 60_000 } };
  }
  if (step === "escalate") return { send: route.send, next: null };
  const next = {
    ...followup,
    remaining: followup.remaining - 1,
    nextAt: now + followup.everyMinutes * 60_000,
  };
  return { send: route.send, next: followupStep(next) ? next : null };
}

function summaryTiming(summary: SummarySettings): Timing {
  const [hour, minute] = summary.time.split(":").map(Number);
  const time = { hour, minute, zone: summary.zone };
  return summary.every === "weekly" ? weekly([summary.day], time) : daily(time);
}

/** Whether a summary time has passed since the last one. */
export function summaryDue(
  summary: SummarySettings,
  since: number,
  now: number,
): boolean {
  const next = nextRun(summaryTiming(summary), new Date(since));
  return next !== null && next.getTime() <= now;
}
