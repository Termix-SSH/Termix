import { useSyncExternalStore } from "react";
import type {
  DesktopConnectItem,
  DesktopConnectRequest,
} from "@/types/desktop-bridge";

/**
 * ssh, rdp and vnc links and .rdp files opened with the desktop app. Each
 * one waits here until the person connects, saves or cancels on the Quick
 * Connect page. Nothing in this file connects.
 */

const PROTOCOLS = ["ssh", "rdp", "vnc"];
/** A page can open links in a loop. */
const MAX_WAITING = 10;

/** Links and files that were not taken, for a short message. */
export type ConnectNotice = Exclude<
  DesktopConnectItem,
  { connect: DesktopConnectRequest }
>;

type Listener = (item: DesktopConnectItem) => void;

let waiting: DesktopConnectRequest[] = [];
const notices: ConnectNotice[] = [];
const stores = new Set<() => void>();
let listener: Listener | null = null;

function change(next: DesktopConnectRequest[]): void {
  waiting = next;
  for (const update of stores) update();
}

/** False when it is not about connecting, so it is some other link. */
export function takeConnectItem(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const item = raw as DesktopConnectItem;
  if ("connect" in item) {
    const { protocol, host } = item.connect ?? {};
    if (!PROTOCOLS.includes(protocol) || typeof host !== "string") return true;
    const same = JSON.stringify(item.connect);
    if (
      waiting.length < MAX_WAITING &&
      !waiting.some((other) => JSON.stringify(other) === same)
    )
      change([...waiting, item.connect]);
  } else if (!("refused" in item) && !("off" in item)) return false;
  else if (!listener) {
    if (notices.length < MAX_WAITING) notices.push(item);
    return true;
  }
  listener?.(item);
  return true;
}

/** Calls `next` for what came before and everything after. One at a time. */
export function onConnectItem(next: Listener): () => void {
  listener = next;
  for (const connect of waiting) next({ connect });
  for (const notice of notices.splice(0)) next(notice);
  return () => {
    if (listener === next) listener = null;
  };
}

/** The one being asked about, or null. */
export function useConnectRequest(): DesktopConnectRequest | null {
  return useSyncExternalStore(
    (update) => {
      stores.add(update);
      return () => stores.delete(update);
    },
    () => waiting[0] ?? null,
  );
}

/** Done with this one. True when another waits. */
export function finishConnectRequest(request: DesktopConnectRequest): boolean {
  change(waiting.filter((other) => other !== request));
  return waiting.length > 0;
}

/** Test seam. */
export function resetConnectRequests(): void {
  waiting = [];
  notices.length = 0;
  listener = null;
}
