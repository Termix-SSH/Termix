// Moves a terminal into its own window and hears when it comes back. The
// session stays on the server, so the new window attaches to it. The desktop
// app and a browser work the same way.
import type { Tab } from "@/types/ui-types";

const ENDED = "termix:popout-ended";

export interface PopoutTarget {
  hostId: number;
  sessionId: string;
  instanceId: string;
}

interface Shareable {
  getShareTarget?: () => {
    hostId: number;
    sessionId: string;
    tabInstanceId?: string;
  } | null;
}

/** What a new window needs to take this tab, or null when it can't move. */
export function popoutTarget(tab: Tab): PopoutTarget | null {
  if (tab.type !== "terminal" || tab.parentSplitTabId) return null;
  const share = (
    tab.terminalRef?.current as Shareable | null | undefined
  )?.getShareTarget?.();
  if (!share) return null;
  return {
    hostId: share.hostId,
    sessionId: share.sessionId,
    instanceId: share.tabInstanceId ?? tab.instanceId ?? tab.id,
  };
}

const open = new Map<string, () => void>();

/**
 * Opens the window. onClosed runs once it closes, saying whether its shell
 * ended there. False when the browser blocked it.
 */
export function openPopout(
  target: PopoutTarget,
  onClosed: (ended: boolean) => void,
): boolean {
  const url = new URL(window.location.href);
  url.hash = "";
  url.search = new URLSearchParams({
    view: "terminal",
    popout: "1",
    hostId: String(target.hostId),
    sessionId: target.sessionId,
    instanceId: target.instanceId,
  }).toString();
  const child = window.open(
    url.toString(),
    `termix-popout-${target.instanceId}`,
    `popup,width=960,height=640,left=${window.screenX + 48},top=${window.screenY + 48}`,
  );
  if (!child) return false;

  let ended = false;
  const hear = (event: MessageEvent) => {
    if (event.source !== child) return;
    if (event.origin !== window.location.origin) return;
    if (event.data?.type === ENDED) ended = true;
  };
  window.addEventListener("message", hear);
  const forget = () => {
    clearInterval(timer);
    window.removeEventListener("message", hear);
    open.delete(target.instanceId);
  };
  const timer = setInterval(() => {
    if (!child.closed) return;
    forget();
    onClosed(ended);
  }, 500);
  open.set(target.instanceId, () => {
    forget();
    child.close();
  });
  return true;
}

/** Closes every moved window without taking its tab back. */
export function closePopouts(): void {
  for (const close of [...open.values()]) close();
}

/** Called in the moved window: whether there is a main window to go back to. */
export function hasMainWindow(): boolean {
  return !!window.opener;
}

/** Called in the moved window once its shell ended, so no tab comes back. */
export function endPopout(): void {
  (window.opener as Window | null)?.postMessage(
    { type: ENDED },
    window.location.origin,
  );
  window.close();
}
