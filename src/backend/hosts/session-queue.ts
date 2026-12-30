import type { Client } from "ssh2";

const WAIT_MS = 10_000;

type Callback = (error: Error | undefined, channel?: Channel) => void;
type Open = (...args: unknown[]) => unknown;
interface Channel {
  once: (event: "close", listener: () => void) => unknown;
}
interface Waiting {
  start: () => void;
  fail: (error: Error) => void;
}

function refused(error: Error | undefined): error is Error {
  return !!error && /channel open failure/i.test(error.message);
}

/**
 * Hosts can allow only a few sessions on one connection (MaxSessions). When
 * one refuses another, nothing ran yet, so it is asked again once a session
 * that is open has closed.
 */
export function queueSessions(client: Client): void {
  const target = client as unknown as Record<"exec" | "sftp", Open | undefined>;
  const waiting: Waiting[] = [];
  let open = 0;
  let limit = Number.POSITIVE_INFINITY;

  const next = () => {
    if (open < limit) waiting.shift()?.start();
  };
  const wait = (start: () => void, callback: Callback, error: Error) => {
    const entry: Waiting = {
      start: () => {
        clearTimeout(timer);
        start();
      },
      fail: (reason) => {
        clearTimeout(timer);
        callback(reason);
      },
    };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(entry), 1);
      callback(error);
    }, WAIT_MS);
    waiting.push(entry);
  };

  for (const name of ["exec", "sftp"] as const) {
    const original = target[name];
    if (typeof original !== "function") continue;
    target[name] = (...args: unknown[]) => {
      const callback = args.at(-1);
      if (typeof callback !== "function") return original.apply(client, args);
      const answer = callback as Callback;
      const start = () => {
        open += 1;
        const done = () => {
          open -= 1;
          next();
        };
        try {
          original.apply(client, [
            ...args.slice(0, -1),
            (error: Error | undefined, channel?: Channel) => {
              if (channel && !error) {
                channel.once("close", done);
                return answer(error, channel);
              }
              open -= 1;
              if (refused(error) && open > 0) {
                limit = open;
                return wait(start, answer, error);
              }
              answer(error, channel);
              next();
            },
          ]);
        } catch (error) {
          open -= 1;
          answer(error as Error);
        }
      };
      if (open < limit) start();
      else {
        wait(
          start,
          answer,
          new Error("(SSH) Channel open failure: no free session on the host"),
        );
      }
      return client;
    };
  }

  client.once("close", () => {
    for (const entry of waiting.splice(0)) {
      entry.fail(new Error("The SSH connection closed"));
    }
  });
}
