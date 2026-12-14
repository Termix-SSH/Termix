import { coreFetch } from "./plugin-transport";

/**
 * The app's one live stream from the server (/events). Alerts and jobs both
 * listen here, so a window uses one connection, not one per feature.
 */

interface ServerSentEvent {
  event: string;
  data: string;
}

export function parseServerSentEvents(
  buffer: string,
  onEvent: (event: ServerSentEvent) => void,
): string {
  const blocks = buffer.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    if (data.length > 0) onEvent({ event, data: data.join("\n") });
  }
  return rest;
}

type Handler = (data: unknown) => void;

interface UserEventsDeps {
  connect: (topics: string[], init: RequestInit) => Promise<Response>;
  retryMs?: number;
}

export function createUserEventsClient(deps: UserEventsDeps) {
  const retryMs = deps.retryMs ?? 5_000;
  const wanted = new Map<string, number>();
  const handlers = new Map<string, Set<Handler>>();
  const statusListeners = new Set<(up: boolean) => void>();
  let controller: AbortController | null = null;
  let scheduled = false;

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
    for (const listener of statusListeners) listener(up);
  };

  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });

  async function run(topics: string[], signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        const response = await deps.connect(topics, {
          headers: { Accept: "text/event-stream" },
          signal,
        });
        if (!response.ok || !response.body) throw new Error("stream failed");
        setStatus(true);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done || signal.aborted) break;
          buffer = parseServerSentEvents(
            buffer + decoder.decode(value, { stream: true }),
            (event) => {
              try {
                emit(event.event, JSON.parse(event.data));
              } catch {
                // A malformed event is skipped.
              }
            },
          );
        }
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
      if (topics.length === 0) return;
      controller = new AbortController();
      void run(topics, controller.signal);
    });
  };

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
    onStatus(listener: (up: boolean) => void): () => void {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },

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

/** The app's one client. */
export function userEventsClient(): UserEventsClient {
  if (!shared) {
    shared = createUserEventsClient({
      connect: (topics, init) =>
        coreFetch(
          `/events?topics=${encodeURIComponent(topics.join(","))}`,
          init,
        ),
    });
  }
  return shared;
}
