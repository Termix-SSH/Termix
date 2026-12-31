import type { Client } from "ssh2";

interface PingableClient {
  _protocol?: { ping?: () => void };
  _callbacks?: unknown[];
}

/**
 * Times one SSH keepalive round trip to the host. ssh2 has no public call for
 * this, so it uses the same private queue its own keepalive uses. Null when it
 * can't be measured or the host doesn't answer in time.
 */
export function measureSshDelay(
  client: Client | null | undefined,
  timeoutMs = 5_000,
  now: () => number = Date.now,
): Promise<number | null> {
  const raw = client as unknown as PingableClient | null | undefined;
  const protocol = raw?._protocol;
  const callbacks = raw?._callbacks;
  if (typeof protocol?.ping !== "function" || !Array.isArray(callbacks))
    return Promise.resolve(null);
  return new Promise((resolve) => {
    const start = now();
    const timer = setTimeout(() => resolve(null), timeoutMs);
    timer.unref?.();
    callbacks.push(() => {
      clearTimeout(timer);
      resolve(Math.max(0, now() - start));
    });
    try {
      protocol.ping!();
    } catch {
      callbacks.pop();
      clearTimeout(timer);
      resolve(null);
    }
  });
}
