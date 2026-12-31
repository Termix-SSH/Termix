/**
 * One ping with the system's own program. It is started with a list of
 * arguments, never through a shell, and takes nothing but an IP address.
 */

import { execFile } from "node:child_process";
import { isIP } from "node:net";
import path from "node:path";

export type PingAnswer =
  | { state: "reply"; ms: number | null }
  /** A machine on the way answered in place of the target. */
  | { state: "stop"; address: string }
  | { state: "none" }
  /** There is no ping here, or it may not run. */
  | { state: "unavailable" };

export interface PingOptions {
  /** How many stops the packet may take. */
  hops?: number;
  signal?: AbortSignal;
  platform?: NodeJS.Platform;
}

function command(
  address: string,
  hops: number | undefined,
  platform: NodeJS.Platform,
): [string, string[]] {
  const v6 = isIP(address) === 6;
  const limit = (flag: string) => (hops ? [flag, String(hops)] : []);
  if (platform === "win32") {
    // By full path: Windows looks for a bare name in the current folder first.
    const { SystemRoot: root = "C:\\Windows" } = process.env;
    return [
      path.win32.join(root, "System32", "PING.EXE"),
      ["-n", "1", "-w", "1000", ...limit("-i"), address],
    ];
  }
  if (platform === "darwin") {
    return v6
      ? ["/sbin/ping6", ["-n", "-c", "1", ...limit("-h"), address]]
      : [
          "/sbin/ping",
          ["-n", "-c", "1", "-W", "1000", ...limit("-m"), address],
        ];
  }
  return ["ping", ["-n", "-c", "1", "-W", "1", ...limit("-t"), address]];
}

const number = (text: string | undefined) =>
  text === undefined ? null : Number(text);

/** Windows prints in its own language, so only the shape of a line counts. */
function readWindows(stdout: string, target: string): PingAnswer {
  const line = stdout.split(/\r?\n/).filter((text) => text.trim())[1] ?? "";
  const from = line
    .split(/[\s,]+/)
    .map((word) => word.replace(/:$/, ""))
    .find((word) => isIP(word));
  if (!from) return { state: "none" };
  if (/TTL=/i.test(line)) {
    return {
      state: "reply",
      ms: number(/[=<](\d+)\D{0,6}TTL=/i.exec(line)?.[1]),
    };
  }
  // An IPv6 reply has no TTL, only the time at the end.
  const time = /[=<](\d+)\D{0,6}$/.exec(line);
  if (from === target && time) return { state: "reply", ms: Number(time[1]) };
  return { state: "stop", address: from };
}

export function readPing(
  stdout: string,
  target: string,
  platform: NodeJS.Platform,
): PingAnswer {
  if (platform === "win32") return readWindows(stdout, target);
  const reply = /bytes from .*time[=<]([\d.]+) ?ms/.exec(stdout);
  if (reply) return { state: "reply", ms: Number(reply[1]) };
  const stop =
    /(?:^From |bytes from )([\da-fA-F.:]+?):? .*(?:exceeded|Unreachable)/m.exec(
      stdout,
    );
  if (stop && isIP(stop[1])) return { state: "stop", address: stop[1] };
  return { state: "none" };
}

/** Longer than any single try waits, for a program that hangs. */
const KILL_MS = 5000;

export function ping(
  address: string,
  { hops, signal, platform = process.platform }: PingOptions = {},
): Promise<PingAnswer> {
  if (!isIP(address)) return Promise.resolve({ state: "unavailable" });
  const [program, args] = command(address, hops, platform);
  const { PATH, SystemRoot } = process.env;
  return new Promise((resolve) => {
    execFile(
      program,
      args,
      {
        shell: false,
        signal,
        timeout: KILL_MS,
        encoding: "latin1",
        windowsHide: true,
        // Not the server's own variables, some of them are secrets.
        env: { PATH, SystemRoot, LC_ALL: "C" },
      },
      (_error, stdout, stderr) => {
        if (signal?.aborted) return resolve({ state: "none" });
        // It prints its first line before it waits, unless it can't run.
        if (!stdout.trim() && !/unreachable|no route/i.test(stderr)) {
          return resolve({ state: "unavailable" });
        }
        resolve(readPing(stdout, address, platform));
      },
    );
  });
}
