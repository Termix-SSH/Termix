/**
 * Runs a connection check and keeps the one each person is running. In memory
 * only: the dialog asks for it while it is open, and a run nobody asks for
 * stops.
 */

import { randomUUID } from "node:crypto";
import dns from "node:dns/promises";
import { isIP } from "node:net";
import type { Client } from "ssh2";
import type {
  CheckPart,
  CheckResult,
  CheckRun,
  CheckVerdict,
  NameResult,
  PathResult,
  PortResult,
} from "../../../types/host-check.js";
import { sshLogger } from "../../logging/logger.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { withTimeout } from "../../utils/with-timeout.js";
import { jumpChainPool } from "../jump-chain-pool.js";
import { dialDirect, dialThrough } from "../scan/dial.js";
import { hear, hearWeb, isWebBanner } from "../scan/probe.js";
import { orderSshAddresses } from "../ssh-dns.js";
import { ping } from "./ping.js";
import type { CheckPlan, CheckPort, CheckStop } from "./plan.js";
import { verdictOf } from "./verdict.js";

const RUN_MS = 60_000;
const NAME_MS = 5000;
const PORT_MS = 3000;
const TRIES = 3;
const MAX_HOPS = 20;
/** The dialog asks about twice a second. */
const UNASKED_MS = 10_000;
/** How long a finished run can still be read. */
const KEEP_MS = 60_000;

interface Run {
  view: CheckRun;
  hostId: number;
  abort: AbortController;
  askedAt: number;
}

const TARGETS = ["proxy", "jump", "host"];
const KINDS = ["name", "port", "ping", "path"];
const PROTOCOLS = ["ssh", "rdp", "vnc", "ard", "telnet"];

/** The order a connection meets them, whichever came in first. */
const rank = (result: CheckResult) =>
  TARGETS.indexOf(result.target) * 100 +
  KINDS.indexOf(result.kind) * 10 +
  (result.kind === "port" ? PROTOCOLS.indexOf(result.protocol) : 0);

type Dial = (port: number) => ReturnType<typeof dialDirect>;

const runs = new Map<string, Run>();

async function lookUp(
  stop: CheckStop,
): Promise<{ result: NameResult; address: string | null }> {
  const name = stop.host.trim().replace(/^\[|\]$/g, "");
  const say = (
    state: NameResult["state"],
    addresses: string[] = [],
    address: string | null = null,
  ) => ({
    result: {
      kind: "name" as const,
      target: stop.target,
      state,
      name: stop.visible ? name : null,
      addresses: stop.visible ? addresses : [],
    },
    address,
  });
  if (isIP(name)) return say("address", [name], name);
  let found: { address: string; family: number }[];
  try {
    found = await withTimeout(
      dns.lookup(name, { all: true }),
      NAME_MS,
      "timeout",
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return say(code === "ENOTFOUND" ? "unknown" : "noAnswer");
  }
  const addresses = [...new Set(found.map((entry) => entry.address))];
  try {
    return say("found", addresses, orderSshAddresses(found, stop.family)[0]);
  } catch {
    return say(addresses.length ? "wrongFamily" : "unknown", addresses);
  }
}

async function readAnswer(
  first: Parameters<typeof hear>[0],
  port: number,
  dial: Dial,
): Promise<NonNullable<PortResult["answer"]>> {
  const heard = await hear(first, port);
  if (!heard.silent) return { ...heard, web: isWebBanner(heard.banner) };
  // Some web servers wait for a whole request before they say a word.
  const again = await dial(port);
  const web = "stream" in again ? await hearWeb(again.stream) : null;
  return web
    ? { protocol: null, web: true, banner: web, silent: false }
    : { ...heard, web: false };
}

async function checkPort(
  stop: CheckStop,
  { protocol, port }: CheckPort,
  through: boolean,
  dial: Dial,
  signal: AbortSignal,
): Promise<PortResult> {
  const tries: PortResult["tries"] = [];
  let failed: Exclude<PortResult["state"], "open"> = "noAnswer";
  let open: Parameters<typeof hear>[0] | null = null;
  // One after another, so a server that counts connections stays calm.
  while (tries.length < TRIES && !signal.aborted) {
    const started = performance.now();
    const dialed = await dial(port);
    if ("stream" in dialed) {
      tries.push(Math.round((performance.now() - started) * 10) / 10);
      open?.destroy();
      open = dialed.stream;
    } else {
      tries.push(null);
      failed = dialed.failed;
      if (failed === "nameUnknown" || failed === "forwardingRefused") break;
    }
  }
  let answer: PortResult["answer"] = null;
  if (open && protocol !== "proxy" && !signal.aborted) {
    const stream = open;
    signal.addEventListener("abort", () => stream.destroy(), { once: true });
    answer = await readAnswer(stream, port, dial);
    if (!stop.visible) answer.banner = null;
  } else {
    open?.destroy();
  }
  return {
    kind: "port",
    target: stop.target,
    protocol,
    port,
    through,
    state: open ? "open" : failed,
    tries,
    answer,
  };
}

/** Everything about one machine that is dialed from here. */
async function checkStop(
  stop: CheckStop,
  add: (result: CheckResult) => void,
  signal: AbortSignal,
): Promise<void> {
  const { result, address } = await lookUp(stop);
  add(result);
  if (!address || signal.aborted) return;
  const dial: Dial = (port) => dialDirect(address, port, PORT_MS, signal);
  await Promise.all([
    ...stop.ports.map(async (port) =>
      add(await checkPort(stop, port, false, dial, signal)),
    ),
    ping(address, { signal }).then((answer) =>
      add({
        kind: "ping",
        target: stop.target,
        state: answer.state === "stop" ? "none" : answer.state,
        ms: answer.state === "reply" ? answer.ms : null,
      }),
    ),
  ]);
}

/** The ports of a host as its last jump host reaches them. */
async function checkBehind(
  stop: CheckStop,
  client: Client,
  add: (result: CheckResult) => void,
  signal: AbortSignal,
): Promise<void> {
  const host = stop.host.trim().replace(/^\[|\]$/g, "");
  const dial: Dial = (port) => dialThrough(client, host, port, PORT_MS);
  await Promise.all(
    stop.ports.map(async (port) =>
      add(await checkPort(stop, port, true, dial, signal)),
    ),
  );
}

async function checkPath(
  stop: CheckStop,
  add: (result: CheckResult) => void,
  signal: AbortSignal,
): Promise<void> {
  const { result, address } = await lookUp(stop);
  if (!address) return add(result);
  const path: PathResult = {
    kind: "path",
    target: stop.target,
    state: "lost",
    hops: [],
  };
  add(path);
  for (let hops = 1; hops <= MAX_HOPS && !signal.aborted; hops++) {
    const answer = await ping(address, { hops, signal });
    if (signal.aborted) return;
    if (answer.state === "unavailable") {
      path.state = "unavailable";
      return;
    }
    if (answer.state === "reply") {
      path.hops.push(address);
      path.state = "reached";
      return;
    }
    path.hops.push(answer.state === "stop" ? answer.address : null);
  }
}

async function work(
  plan: CheckPlan,
  view: CheckRun,
  signal: AbortSignal,
): Promise<CheckVerdict | null> {
  const add = (result: CheckResult) => {
    if (signal.aborted) return;
    view.results.push(result);
    view.results.sort((a, b) => rank(a) - rank(b));
  };
  if (plan.noPorts) return { code: "noPorts", target: "host" };
  if (plan.jumpMissing) return { code: "jumpMissing", target: "jump" };
  const { behind, knock } = plan;

  if (view.part === "path") {
    await checkPath(plan.direct[0], add, signal);
    return null;
  }

  if (view.part === "base") {
    await Promise.all(plan.direct.map((stop) => checkStop(stop, add, signal)));
    if (signal.aborted) return null;
    const verdict = verdictOf(view.results, { knock, waiting: !!behind });
    if (!behind || (verdict.code !== "jumpFine" && verdict.code !== "flaky")) {
      return verdict;
    }
  }
  if (!behind) return null;

  const { jumpHosts, ownerId, stop } = behind;
  const lease =
    view.part === "through"
      ? await jumpChainPool.acquire(jumpHosts, ownerId).catch(() => null)
      : jumpChainPool.acquireOpen(jumpHosts, ownerId);
  if (!lease) {
    if (view.part === "through") return { code: "jumpLogin", target: "jump" };
    view.canGoThrough = true;
    return verdictOf(view.results, { knock, waiting: true });
  }
  try {
    if (!signal.aborted) await checkBehind(stop, lease.client, add, signal);
  } finally {
    lease.release();
  }
  return verdictOf(view.results, { knock, waiting: false });
}

async function finish(
  run: Run,
  plan: CheckPlan,
  userId: string,
): Promise<void> {
  const { view, abort } = run;
  const limit = setTimeout(() => {
    view.state = "timedOut";
    abort.abort();
  }, RUN_MS);
  const unasked = setInterval(() => {
    if (Date.now() - run.askedAt > UNASKED_MS) abort.abort();
  }, 1000);
  const stopped = new Promise<null>((resolve) => {
    abort.signal.addEventListener("abort", () => resolve(null), { once: true });
  });
  try {
    const verdict = await Promise.race([
      work(plan, view, abort.signal),
      stopped,
    ]);
    if (!abort.signal.aborted) {
      view.verdict = verdict;
      view.state = "done";
    } else if (view.state === "running") {
      view.state = "stopped";
    }
  } catch (error) {
    view.state = "failed";
    sshLogger.warn("A connection check failed", {
      operation: "host_check",
      userId,
      hostId: run.hostId,
      error: getErrorMessage(error),
    });
  } finally {
    clearTimeout(limit);
    clearInterval(unasked);
    abort.abort();
    setTimeout(() => {
      if (runs.get(userId) === run) runs.delete(userId);
    }, KEEP_MS).unref();
  }
}

/** Starts a check and ends the one this person had running. */
export function startCheck(
  userId: string,
  hostId: number,
  part: CheckPart,
  plan: CheckPlan,
): CheckRun {
  runs.get(userId)?.abort.abort();
  const run: Run = {
    hostId,
    abort: new AbortController(),
    askedAt: Date.now(),
    view: {
      id: randomUUID(),
      part,
      state: "running",
      hidden: plan.hidden,
      knock: plan.knock,
      canGoThrough: false,
      canTrace: plan.direct[0]?.visible === true,
      results: [],
      verdict: null,
    },
  };
  runs.set(userId, run);
  void finish(run, plan, userId);
  return run.view;
}

function find(userId: string, hostId: number, id: string): Run | null {
  const run = runs.get(userId);
  return run?.hostId === hostId && run.view.id === id ? run : null;
}

export function readCheck(
  userId: string,
  hostId: number,
  id: string,
): CheckRun | null {
  const run = find(userId, hostId, id);
  if (!run) return null;
  run.askedAt = Date.now();
  return run.view;
}

export function stopCheck(userId: string, hostId: number, id: string): boolean {
  const run = find(userId, hostId, id);
  if (run?.view.state !== "running") return false;
  run.abort.abort();
  return true;
}
