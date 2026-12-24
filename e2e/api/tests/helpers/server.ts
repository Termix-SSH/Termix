// What the server process holds open towards the test host.
import { execFileSync } from "node:child_process";
import dns from "node:dns/promises";
import { expect, inject } from "vitest";
import { target } from "./env.ts";

/** Null when the server runs on another machine, where nobody can look. */
async function connectionsToHost(): Promise<number | null> {
  const pid = inject("pid");
  if (!pid) return null;
  const { address } = await dns.lookup(target.host);
  const lines = execFileSync("ss", ["-tnpH", "state", "established"], {
    encoding: "utf8",
  }).split("\n");
  return lines.filter(
    (line) => line.includes(`pid=${pid},`) && line.includes(`${address}:`),
  ).length;
}

/** Runs `work`, then expects every connection it made to be closed again. */
export async function leavesNothingOpen(
  work: () => Promise<void>,
  withinMs = 30_000,
): Promise<void> {
  const before = await connectionsToHost();
  await work();
  if (before === null) return;
  await expect
    .poll(connectionsToHost, { timeout: withinMs, interval: 500 })
    .toBeLessThanOrEqual(before);
}
