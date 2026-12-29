import type { Request, Response } from "express";
import { endQuietly } from "../utils/end-quietly.js";

/**
 * One event stream per browser window, shared by every topic (alerts, jobs).
 * Each stream costs one of the six HTTP/1.1 connections a browser allows per
 * server, so features publish here instead of opening their own.
 */

interface UserEvent {
  event: string;
  data: unknown;
}

/** Events sent to a stream right after it opens, for one topic. */
type HelloProvider = (userId: string) => Promise<UserEvent[]> | UserEvent[];

interface Client {
  res: Response;
  topics: ReadonlySet<string>;
}

/** What may wait for a window that reads slower than events come in. */
const MAX_WAITING_BYTES = 4 * 1024 * 1024;

export function createUserEvents() {
  const clients = new Map<string, Set<Client>>();
  const hellos = new Map<string, HelloProvider>();

  const frame = (event: string, data: unknown) =>
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

  const write = (res: Response, text: string) => {
    // A window that stopped reading connects again and gets a fresh hello.
    if (res.writableLength > MAX_WAITING_BYTES) {
      res.destroy();
      return;
    }
    try {
      res.write(text);
    } catch {
      // The close handler removes it.
    }
  };

  const end = (client: Client) => {
    endQuietly(client.res);
  };

  return {
    async open(
      req: Request,
      res: Response,
      userId: string,
      topics: readonly string[],
      options: { skipHello?: boolean } = {},
    ): Promise<void> {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders?.();

      const client: Client = { res, topics: new Set(topics) };
      let set = clients.get(userId);
      if (!set) {
        set = new Set();
        clients.set(userId, set);
      }
      set.add(client);

      const heartbeat = setInterval(() => {
        try {
          res.write(": keepalive\n\n");
        } catch {
          close();
        }
      }, 30_000);
      heartbeat.unref?.();

      const close = () => {
        clearInterval(heartbeat);
        const current = clients.get(userId);
        current?.delete(client);
        if (current?.size === 0) clients.delete(userId);
      };
      req.on("close", close);

      if (options.skipHello) return;
      for (const topic of client.topics) {
        const hello = hellos.get(topic);
        if (!hello) continue;
        try {
          for (const item of await hello(userId)) {
            write(res, frame(item.event, item.data));
          }
        } catch {
          // The next published event brings the stream up to date.
        }
      }
    },

    /** Sets what a new stream gets first for a topic. Returns the undo. */
    setHello(topic: string, provider: HelloProvider): () => void {
      hellos.set(topic, provider);
      return () => {
        if (hellos.get(topic) === provider) hellos.delete(topic);
      };
    },

    /** Users with at least one stream open on the topic. */
    users(topic: string): string[] {
      const out: string[] = [];
      for (const [userId, set] of clients) {
        if ([...set].some((client) => client.topics.has(topic))) {
          out.push(userId);
        }
      }
      return out;
    },

    publish(userId: string, topic: string, event: string, data: unknown) {
      let text: string | undefined;
      for (const client of clients.get(userId) ?? []) {
        if (!client.topics.has(topic)) continue;
        text ??= frame(event, data);
        write(client.res, text);
      }
    },

    /** To every window of a user, whatever topics it listens to. */
    publishAll(userId: string, event: string, data: unknown) {
      const text = frame(event, data);
      for (const client of clients.get(userId) ?? []) write(client.res, text);
    },

    /** Ends streams that only listen to this topic, when its feature stops. */
    closeTopic(topic: string): void {
      for (const [userId, set] of clients) {
        for (const client of set) {
          if (client.topics.size === 1 && client.topics.has(topic)) {
            end(client);
            set.delete(client);
          }
        }
        if (set.size === 0) clients.delete(userId);
      }
    },

    closeAll(): void {
      for (const set of clients.values()) {
        for (const client of set) end(client);
      }
      clients.clear();
    },
  };
}

export type UserEvents = ReturnType<typeof createUserEvents>;

/** The one hub the server uses. */
export const userEvents = createUserEvents();
