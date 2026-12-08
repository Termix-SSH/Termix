import { useEffect, useState } from "react";
import { isElectron } from "@/lib/electron";
import { authApi } from "@/main-axios";
import { SYNC_CHANGED_EVENT } from "@/lib/sync-events";

export { SYNC_CHANGED_EVENT };

/** The server this desktop is linked to, and the session it syncs with. */
export interface LinkedSession {
  serverUrl: string;
  token: string;
}

const CACHE_MS = 60_000;
let cached: { at: number; value: LinkedSession | null } | null = null;
let inflight: Promise<LinkedSession | null> | null = null;

if (typeof window !== "undefined") {
  window.addEventListener(SYNC_CHANGED_EVENT, () => {
    cached = null;
  });
}

/** Null on the web, or when this desktop is not linked or signed out. */
export async function getLinkedSession(): Promise<LinkedSession | null> {
  if (!isElectron()) return null;
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  if (!inflight) {
    inflight = authApi
      .get("/sync/link/session")
      .then((response) => {
        const { serverUrl, token } = response.data ?? {};
        const value =
          typeof serverUrl === "string" && typeof token === "string"
            ? { serverUrl: serverUrl.replace(/\/$/, ""), token }
            : null;
        cached = { at: Date.now(), value };
        return value;
      })
      .catch(() => null)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

/**
 * A sandboxed plugin frame can't read the link itself: the frame policy
 * refuses /sync/link/session, and the session must stay in the shell. The
 * frame runtime asks the shell for the server's address instead.
 */
let frameServerUrl: (() => Promise<unknown>) | null = null;

export function setFrameLinkedServerUrl(
  read: (() => Promise<unknown>) | null,
): void {
  frameServerUrl = read;
}

/** The linked server's address alone, or null when not linked. */
export async function getLinkedServerUrl(): Promise<string | null> {
  if (frameServerUrl) {
    const url = await frameServerUrl();
    return typeof url === "string" ? url : null;
  }
  return (await getLinkedSession())?.serverUrl ?? null;
}

export function notifySyncChanged(): void {
  cached = null;
  window.dispatchEvent(new CustomEvent(SYNC_CHANGED_EVENT));
}

/** Whether this desktop is linked to a server, kept current as it changes. */
export function useDesktopLinked(): boolean {
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () =>
      void getLinkedSession().then((session) => {
        if (live) setLinked(!!session);
      });
    read();
    window.addEventListener(SYNC_CHANGED_EVENT, read);
    return () => {
      live = false;
      window.removeEventListener(SYNC_CHANGED_EVENT, read);
    };
  }, []);
  return linked;
}
