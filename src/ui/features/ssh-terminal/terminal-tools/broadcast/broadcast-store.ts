import { useMemo, useSyncExternalStore } from "react";
import {
  getSessionHandle,
  inputSessionsSnapshot,
  listSessions,
  subscribeInputSessions,
  subscribeSessions,
  type TerminalSessionInfo,
} from "../../session-registry";
import {
  applyBroadcast,
  type BroadcastPayload,
  type BroadcastResult,
  type PasswordFillResult,
} from "./broadcast-apply";
import { isSignalKey, stripTerminalReplies } from "./translate-input";

export interface BroadcastState {
  members: readonly string[];
  paused: boolean;
  /** Members asking for a password right now. */
  atPrompt: readonly string[];
}

export interface BroadcastCounts {
  sent: number;
  skipped: number;
}

export interface PasswordFillCounts {
  filled: number;
  notAsking: number;
  noPassword: number;
}

const IDLE: BroadcastState = { members: [], paused: false, atPrompt: [] };

let state = IDLE;
let stopWatchingSessions: (() => void) | null = null;
const promptIds = new Set<string>();
const listeners = new Set<() => void>();
function show(next: BroadcastState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

function publish(next: Omit<BroadcastState, "atPrompt">): void {
  show({
    ...next,
    atPrompt: next.members.filter((id) => promptIds.has(id)),
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getBroadcastState(): BroadcastState {
  return state;
}

export function useBroadcast(): BroadcastState {
  return useSyncExternalStore(subscribe, getBroadcastState);
}

/** The SSH terminals a group can reach, in every tab. */
export function useBroadcastSessions(): TerminalSessionInfo[] {
  const all = useSyncExternalStore(
    subscribeInputSessions,
    inputSessionsSnapshot,
  );
  return useMemo(
    () => all.filter((session) => session.kind !== "local"),
    [all],
  );
}

function openIds(): Set<string> {
  return new Set(listSessions().map((session) => session.id));
}

// Closed tabs leave the group, and a group of one has nobody left to reach.
function pruneClosedSessions(): void {
  const open = openIds();
  const members = state.members.filter((id) => open.has(id));
  if (members.length === state.members.length) return;
  if (
    members.length === 0 ||
    (state.members.length >= 2 && members.length <= 1)
  )
    stopBroadcast();
  else publish({ ...state, members });
}

export function stopBroadcast(): void {
  stopWatchingSessions?.();
  stopWatchingSessions = null;
  publish(IDLE);
}

export function setBroadcastMembers(members: readonly string[]): void {
  if (members.length === 0) {
    stopBroadcast();
    return;
  }
  if (!stopWatchingSessions) {
    stopWatchingSessions = subscribeSessions(pruneClosedSessions);
  }
  publish({ ...state, members: [...new Set(members)] });
}

/** Starts a group, adds the terminal to it, or ends it from a member. */
export function toggleBroadcast(id: string): void {
  if (state.members.includes(id)) stopBroadcast();
  else setBroadcastMembers([...state.members, id]);
}

export function setBroadcastPaused(paused: boolean): void {
  publish({ ...state, paused });
}

export function reportPasswordPrompt(id: string, asking: boolean): void {
  if (promptIds.has(id) === asking) return;
  if (asking) promptIds.add(id);
  else promptIds.delete(id);
  if (state.members.includes(id)) publish(state);
}

/** Types into one member, here or in the frame that holds it. */
function deliver(
  id: string,
  payload: BroadcastPayload,
): BroadcastResult | Promise<BroadcastResult> {
  const own = getSessionHandle(id);
  if (own) return applyBroadcast(own, payload);
  return "skipped";
}

function mirrorFrom(sourceId: string, payload: BroadcastPayload): void {
  if (state.paused || !state.members.includes(sourceId)) return;
  for (const id of state.members) {
    if (id !== sourceId) void deliver(id, payload);
  }
}

/** Hands what a member's user typed to the rest of the group. */
export function mirrorTypedInput(sourceId: string, data: string): void {
  if (state.paused || !state.members.includes(sourceId)) return;
  const source = getSessionHandle(sourceId);
  if (!source) return;
  const typed = stripTerminalReplies(data);
  if (!typed) return;
  const signal = isSignalKey(typed);
  // A password typed here must never reach the other hosts.
  if (source.isAtPasswordPrompt() && !signal) return;
  const payload: BroadcastPayload = {
    kind: "typed",
    typed,
    modes: source.getInputModes(),
    signal,
  };
  mirrorFrom(sourceId, payload);
}

async function sendHere(payload: BroadcastPayload): Promise<BroadcastCounts> {
  const results = await Promise.all(
    state.members.map((id) => deliver(id, payload)),
  );
  const sent = results.filter((result) => result === "sent").length;
  return { sent, skipped: results.length - sent };
}

/** Sends text from the compose box or the send key menu to every member. */
export async function sendToBroadcastGroup(
  text: string,
  options: { run?: boolean; raw?: boolean } = {},
): Promise<BroadcastCounts> {
  const payload: BroadcastPayload = { kind: "text", text, ...options };
  return sendHere(payload);
}

async function fillOne(id: string): Promise<PasswordFillResult> {
  const own = getSessionHandle(id);
  if (own) return own.fillPassword();
  return "no-prompt";
}

/** Fills only the terminals that are asking, each with its own host's password. */
export async function fillPasswords(
  ids: readonly string[],
): Promise<PasswordFillCounts> {
  const counts: PasswordFillCounts = { filled: 0, notAsking: 0, noPassword: 0 };
  const results = await Promise.all(
    ids.map((id) => fillOne(id).catch(() => "no-password" as const)),
  );
  for (const result of results) {
    if (result === "filled") counts.filled++;
    else if (result === "no-prompt") counts.notAsking++;
    else counts.noPassword++;
  }
  return counts;
}

/** Test seam. */
export function resetBroadcastStore(): void {
  stopBroadcast();
  promptIds.clear();
}
