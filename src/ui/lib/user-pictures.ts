import { useEffect, useSyncExternalStore } from "react";
import {
  getUserPicture,
  getUserPictures,
  type UserPictures,
} from "@/api/user-pictures-api";
import { userEventsClient } from "@/api/user-events";
import { createListeners } from "@/lib/listeners";

/** Profile pictures, asked for once and shared by everything that draws a user. */

const STALE_MS = 30_000;
const NONE = { userId: null, shown: null, pictures: {} } as const;

type State = UserPictures | typeof NONE;

let state: State = NONE;
let loadedAt = 0;
let loading: Promise<void> | null = null;
let again = false;
let watching = false;
/** Object URLs by user and cache tag. */
const urls = new Map<string, string>();
const fetching = new Set<string>();
const listeners = createListeners();

async function load(): Promise<void> {
  try {
    do {
      again = false;
      const next = await getUserPictures();
      state = next;
      listeners.emit();
    } while (again);
  } catch {
    // An older linked server has no pictures.
  } finally {
    loadedAt = Date.now();
    loading = null;
  }
}

export function refreshUserPictures(): Promise<void> {
  if (loading) again = true;
  else loading = load();
  return loading;
}

export function forgetUserPictures(): void {
  for (const url of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
  state = NONE;
  loadedAt = 0;
  listeners.emit();
}

function watch(): void {
  if (watching) return;
  watching = true;
  const events = userEventsClient();
  events.on("profile-picture", () => void refreshUserPictures());
  // Anything saved while the stream was down was not heard.
  events.onStatus((up) => {
    if (up) void refreshUserPictures();
  });
  window.addEventListener("termix:logout", forgetUserPictures);
}

async function loadPicture(userId: string, etag: string): Promise<void> {
  const key = `${userId}:${etag}`;
  if (urls.has(key) || fetching.has(key)) return;
  fetching.add(key);
  try {
    const blob = await getUserPicture(userId, etag);
    for (const [old, url] of urls) {
      if (old.startsWith(`${userId}:`)) {
        URL.revokeObjectURL(url);
        urls.delete(old);
      }
    }
    urls.set(key, URL.createObjectURL(blob));
    listeners.emit();
  } catch {
    // The icon stays.
  } finally {
    fetching.delete(key);
  }
}

/** What is known about pictures, loaded on first use. */
export function useUserPictures(): State {
  useEffect(() => {
    watch();
    if (Date.now() - loadedAt > STALE_MS) void refreshUserPictures();
  }, []);
  return useSyncExternalStore(listeners.subscribe, () => state);
}

/**
 * A URL for one user's picture, or null. Leave the id out for the signed in
 * user.
 */
export function useUserPicture(userId?: string | null): string | null {
  const known = useUserPictures();
  const id = userId === undefined ? known.userId : userId;
  const etag = id ? (known.pictures as Record<string, string>)[id] : undefined;
  const url = useSyncExternalStore(listeners.subscribe, () =>
    id && etag ? (urls.get(`${id}:${etag}`) ?? null) : null,
  );
  useEffect(() => {
    if (id && etag) void loadPicture(id, etag);
  }, [id, etag]);
  return url;
}
