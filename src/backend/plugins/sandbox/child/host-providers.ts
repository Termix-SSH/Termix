/** Host locks and host status a plugin provides to core. */
import { type AnyFn, disposables, endpoint, hybrid } from "./process.js";

/** How often the plugin's host locks are read again and sent when changed. */
const LOCK_REPORT_MS = 1000;

/**
 * Core reads host locks synchronously, so the plugin reports its locked hosts
 * and core answers from the last report. The provider is read again every
 * second and a changed report is sent.
 */
export function provideHostLocks(provider: {
  isLocked: AnyFn;
  note: AnyFn;
  allowManualCreate: AnyFn;
  lockedHosts?: AnyFn;
}): AnyFn {
  if (typeof provider?.lockedHosts !== "function") {
    throw new Error(
      "ctx.hosts.locks.provide needs lockedHosts() in a plugin process",
    );
  }
  const report = () => {
    const ids = provider.lockedHosts!() as unknown;
    const hosts: [number, string | null][] = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      if (!Number.isInteger(id) || !provider.isLocked(id)) continue;
      const note = provider.note(id);
      hosts.push([id as number, typeof note === "string" ? note : null]);
    }
    return { hosts, allowManualCreate: provider.allowManualCreate() !== false };
  };
  let last = JSON.stringify(report());
  const registered = endpoint
    .call("hosts.locks.provide", [JSON.parse(last)])
    .then(
      (drop) => () => {
        stop();
        if (typeof drop === "function") return (drop as AnyFn)();
      },
      (error: unknown) => {
        stop();
        throw error;
      },
    );
  const timer = setInterval(() => {
    let next: string;
    try {
      next = JSON.stringify(report());
    } catch (error) {
      console.error(`Host lock report failed: ${(error as Error).message}`);
      return;
    }
    if (next === last) return;
    last = next;
    endpoint
      .call("hosts.locks.update", [JSON.parse(next)])
      .catch((error: Error) =>
        console.error(`Host lock report failed: ${error.message}`),
      );
  }, LOCK_REPORT_MS);
  function stop() {
    clearInterval(timer);
  }
  disposables.push(stop);
  return hybrid(registered, "hosts.locks.provide");
}

/** The status provider's methods as plain functions, plus a batched read. */
export function statusProviderFor(provider: Record<string, AnyFn>) {
  const method = (name: string) => {
    if (typeof provider?.[name] !== "function") {
      throw new Error(`A host status provider needs ${name}`);
    }
    return (...args: unknown[]) => provider[name].call(provider, ...args);
  };
  const get = method("get");
  return {
    start: method("start"),
    stop: method("stop"),
    statusesFor: method("statusesFor"),
    refresh: method("refresh"),
    check: method("check"),
    reportLogin: method("reportLogin"),
    registerPort: method("registerPort"),
    getIntervalSeconds: method("getIntervalSeconds"),
    setIntervalSeconds: method("setIntervalSeconds"),
    getMany: (ids: unknown) =>
      (Array.isArray(ids) ? ids : [])
        .filter((id) => Number.isInteger(id))
        .map((id) => [id, get(id) ?? null]),
  };
}
