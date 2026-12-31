import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";
import {
  getSessionHandle,
  getSessionInfo,
  listSessions,
  subscribeSessions,
} from "../../session-registry";
import { linearRegexReady, loadLinearRegex } from "../../lib/linear-regex";
import {
  createWatchTracker,
  type EndedCommand,
  type WatchHit,
  type WatchRule,
  type WatchTracker,
} from "./match";
import type { HighlightRule } from "../../../../../types/ssh-terminal/terminal-settings";

interface ActiveRule {
  rule: WatchRule;
  tracker: WatchTracker;
}

interface TabWatch {
  rules: Map<string, ActiveRule>;
  unsubscribe: () => void;
}

type WatchAlertSender = (
  sessionId: string,
  rule: WatchRule,
  hit: WatchHit,
) => void;

const tabs = new Map<string, TabWatch>();
const listeners = createListeners();
let version = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let stopWatchingSessions: (() => void) | null = null;
let sendAlert: WatchAlertSender = () => {};

function changed(): void {
  version++;
  listeners.emit();
}

/** The user does not look at Termix now. */
export function isWindowAway(): boolean {
  return (
    typeof document !== "undefined" && (document.hidden || !document.hasFocus())
  );
}

function isAway(sessionId: string): boolean {
  return isWindowAway() || getSessionInfo(sessionId)?.visible === false;
}

function deliver(sessionId: string, rule: WatchRule, hit: WatchHit | null) {
  if (hit) sendAlert(sessionId, rule, hit);
}

function tickAll(): void {
  const now = Date.now();
  for (const [sessionId, tab] of tabs) {
    const away = isAway(sessionId);
    for (const { rule, tracker } of tab.rules.values()) {
      deliver(sessionId, rule, tracker.tick(now, away));
    }
  }
}

function syncBackground(): void {
  if (tabs.size > 0) {
    timer ??= setInterval(tickAll, 1000);
    stopWatchingSessions ??= subscribeSessions(dropClosedSessions);
    return;
  }
  if (timer) clearInterval(timer);
  timer = null;
  stopWatchingSessions?.();
  stopWatchingSessions = null;
}

function dropClosedSessions(): void {
  const open = new Set(listSessions().map((session) => session.id));
  let removed = false;
  for (const [sessionId, tab] of tabs) {
    if (open.has(sessionId)) continue;
    tab.unsubscribe();
    tabs.delete(sessionId);
    removed = true;
  }
  if (!removed) return;
  syncBackground();
  changed();
}

/** Set once at activation: where a fired rule goes. */
export function setWatchAlertSender(sender: WatchAlertSender): void {
  sendAlert = sender;
}

/** Swaps a regex rule onto RE2 once it has loaded. */
function adoptLinearRegex(sessionId: string, rule: WatchRule): void {
  void loadLinearRegex().then(() => {
    const active = tabs.get(sessionId)?.rules.get(rule.id);
    if (active?.rule === rule) active.tracker = createWatchTracker(rule);
  });
}

/** Turns a saved rule on or off for one terminal. */
export function setWatchRule(
  sessionId: string,
  rule: WatchRule,
  on: boolean,
): void {
  let tab = tabs.get(sessionId);
  if (on) {
    if (!tab) {
      const handle = getSessionHandle(sessionId);
      if (!handle) return;
      const created: TabWatch = {
        rules: new Map(),
        unsubscribe: handle.subscribeOutput((chunk) => {
          const now = Date.now();
          const away = isAway(sessionId);
          for (const active of created.rules.values()) {
            deliver(
              sessionId,
              active.rule,
              active.tracker.feed(chunk, now, away),
            );
          }
        }),
      };
      tab = created;
      tabs.set(sessionId, tab);
    }
    tab.rules.set(rule.id, { rule, tracker: createWatchTracker(rule) });
    if (rule.regex && !linearRegexReady()) adoptLinearRegex(sessionId, rule);
  } else if (tab) {
    tab.rules.delete(rule.id);
    if (tab.rules.size === 0) {
      tab.unsubscribe();
      tabs.delete(sessionId);
    }
  }
  syncBackground();
  changed();
}

/** Turns a deleted rule off everywhere. */
export function removeWatchRuleEverywhere(rule: WatchRule): void {
  for (const sessionId of [...tabs.keys()]) {
    setWatchRule(sessionId, rule, false);
  }
}

export function isWatchRuleOn(sessionId: string, ruleId: string): boolean {
  return tabs.get(sessionId)?.rules.has(ruleId) ?? false;
}

export function noteWatchInput(sessionId: string): void {
  const tab = tabs.get(sessionId);
  if (!tab) return;
  const now = Date.now();
  for (const { tracker } of tab.rules.values()) tracker.noteInput(now);
}

/** A command ended in a terminal whose shell marks its commands. */
export function noteCommandEnd(sessionId: string, command: EndedCommand): void {
  const tab = tabs.get(sessionId);
  if (!tab) return;
  const away = isAway(sessionId);
  for (const { rule, tracker } of tab.rules.values()) {
    deliver(sessionId, rule, tracker.ended(command, away));
  }
}

/** How many rules are on for a terminal, kept current. */
export function useWatchCount(sessionId: string | undefined): number {
  useSyncExternalStore(listeners.subscribe, () => version);
  return sessionId ? (tabs.get(sessionId)?.rules.size ?? 0) : 0;
}

export const subscribeWatch = listeners.subscribe;

/** The text of a terminal's match rules that have a color, while they are on. */
export function watchHighlights(
  sessionId: string | undefined,
): HighlightRule[] {
  const rules = sessionId ? tabs.get(sessionId)?.rules.values() : undefined;
  return Array.from(rules ?? []).flatMap(({ rule }) =>
    rule.kind === "match" && rule.pattern && rule.color
      ? [
          {
            id: rule.id,
            pattern: rule.pattern,
            regex: !!rule.regex,
            matchCase: false,
            color: rule.color,
          },
        ]
      : [],
  );
}

/** Test seam. */
export function resetWatchStore(): void {
  for (const tab of tabs.values()) tab.unsubscribe();
  tabs.clear();
  syncBackground();
  sendAlert = () => {};
}
