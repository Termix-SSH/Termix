import { retryPause } from "../retry.js";
import { classifyTunnelError } from "../utils.js";
import { SESSION_EXPIRED_ERROR, type C2STunnel } from "./addresses.js";
import type { TunnelStatus } from "./remote.js";

interface Retry {
  name: string;
  tunnel: C2STunnel;
  /** Why it dropped, shown while waiting. */
  reason: string;
  attempt: () => Promise<{ success: boolean; error?: string }>;
  show: (status: TunnelStatus) => void;
}

/** Trying again with a bad login or an ended session cannot help. */
const isFinal = (reason: string) =>
  reason === SESSION_EXPIRED_ERROR ||
  classifyTunnelError(reason) === "AUTHENTICATION_FAILED";

/** Brings client tunnels back after their relay drops. */
export function createReconnects() {
  const pending = new Map<string, AbortController>();

  const pause = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, ms);
      timer.unref?.();
      signal.addEventListener("abort", done, { once: true });
    });

  function cancel(name: string): void {
    pending.get(name)?.abort();
    pending.delete(name);
  }

  async function run({ name, tunnel, reason, attempt, show }: Retry) {
    cancel(name);
    const stopped = new AbortController();
    pending.set(name, stopped);
    const tries = Number(tunnel.maxRetries) || 3;
    const interval = (Number(tunnel.retryInterval) || 10) * 1000;
    let last = reason;

    for (let n = 1; n <= tries && !isFinal(last); n++) {
      show({ connected: false, status: "WAITING", reason: last });
      await pause(retryPause(interval, n), stopped.signal);
      if (stopped.signal.aborted) return;
      const result = await attempt().catch((error: Error) => ({
        success: false,
        error: error.message,
      }));
      if (stopped.signal.aborted) return;
      if (result.success) {
        pending.delete(name);
        return;
      }
      last = result.error || last;
    }
    pending.delete(name);
    show({ connected: false, status: "ERROR", reason: last });
  }

  return {
    run,
    cancel,
    cancelAll: () => [...pending.keys()].forEach(cancel),
  };
}
