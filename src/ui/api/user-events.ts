import { readServerEvents } from "@/lib/server-events";
import { wait } from "@/lib/wait";
import { createListeners } from "@/lib/listeners";
import { noteRefused } from "@/api/client";
import { coreFetch } from "@/api/plugin-transport";

/**
 * The app's one live stream from the server (/events). Alerts and jobs both
 * listen here, so a window uses one connection, not one per feature.
 */

type Handler = (data: unknown) => void;

interface UserEventsDeps {
  connect: (topics: string[], init: RequestInit) => Promise<Response>;
  retryMs?: number;
  /** How long a hidden window keeps its stream. Not set keeps it for good. */
  hiddenMs?: number;
}

export function createUserEventsClient(deps: UserEventsDeps) {
  const retryMs = deps.retryMs ?? 5_000;
  const wanted = new Map<string, number>();
  const handlers = new Map<string, Set<Handler>>();
  const statusListeners = createListeners<[up: boolean]>();
  let controller: AbortController | null = null;
  let scheduled = false;
  let asleep = false;
  let sleepTimer: ReturnType<typeof setTimeout> | undefined;

  const emit = (event: string, data: unknown) => {
    for (const handler of handlers.get(event) ?? []) {
      try {
        handler(data);
      } catch {
        // One bad listener must not stop the others.
      }
    }
  };

  const setStatus = (up: boolean) => {
    statusListeners.emit(up);
  };

  async function run(topics: string[], signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        const response = await deps.connect(topics, {
          headers: { Accept: "text/event-stream" },
          signal,
        });
        await readServerEvents(
          response,
          signal,
          (event) => {
            try {
              emit(event.event, JSON.parse(event.data));
            } catch {
              // A malformed event is skipped.
            }
          },
          () => setStatus(true),
        );
      } catch {
        // Retried below.
      }
      if (signal.aborted) return;
      setStatus(false);
      await wait(retryMs, signal);
    }
  }

  /** Opens again with the current topics, once per burst of changes. */
  const reconnect = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      controller?.abort();
      controller = null;
      const topics = [...wanted.keys()].sort();
      if (topics.length === 0 || asleep) return;
      controller = new AbortController();
      void run(topics, controller.signal);
    });
  };

  if (deps.hiddenMs !== undefined) {
    const onVisibility = () => {
      clearTimeout(sleepTimer);
      if (document.hidden) {
        sleepTimer = setTimeout(() => {
          asleep = true;
          if (!controller) return;
          controller.abort();
          controller = null;
          setStatus(false);
        }, deps.hiddenMs);
      } else if (asleep) {
        asleep = false;
        reconnect();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    // A tab opened in the background starts out hidden.
    onVisibility();
  }

  return {
    /** Asks for a topic until the returned function is called. */
    want(topic: string): () => void {
      const count = wanted.get(topic) ?? 0;
      wanted.set(topic, count + 1);
      if (count === 0) reconnect();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const left = (wanted.get(topic) ?? 1) - 1;
        if (left > 0) {
          wanted.set(topic, left);
          return;
        }
        wanted.delete(topic);
        reconnect();
      };
    },

    on(event: string, handler: Handler): () => void {
      let set = handlers.get(event);
      if (!set) {
        set = new Set();
        handlers.set(event, set);
      }
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },

    /** Hears when the stream comes up or drops. */
    onStatus: statusListeners.subscribe,

    stop(): void {
      wanted.clear();
      controller?.abort();
      controller = null;
    },
  };
}

export type UserEventsClient = ReturnType<typeof createUserEventsClient>;

let shared: UserEventsClient | null = null;
let shellStream = false;

/**
 * Called once by the app shell. Feature views can also run in a frame (like
 * Mobile's alerts frame) where /events is out of reach; until the shell says
 * so, features keep their own stream.
 */
export function enableShellEventStream(): void {
  shellStream = true;
}

export function hasShellEventStream(): boolean {
  return shellStream;
}

/**
 * Over plain HTTP all tabs of a browser share six connections to the server, so
 * a few tabs in the background would leave none to load with. Such a page can't
 * show notifications from the background either.
 */
const HIDDEN_MS = 60_000;

/** The app's one client. */
export function userEventsClient(): UserEventsClient {
  if (!shared) {
    shared = createUserEventsClient({
      connect: async (topics, init) => {
        const startedAt = performance.now();
        const response = await coreFetch(
          `/events?topics=${encodeURIComponent(topics.join(","))}`,
          init,
        );
        // The server ends the stream with the login, so this window hears it
        // without asking for anything else.
        await noteRefused(response, startedAt);
        return response;
      },
      ...(window.isSecureContext ? {} : { hiddenMs: HIDDEN_MS }),
    });
  }
  return shared;
}
