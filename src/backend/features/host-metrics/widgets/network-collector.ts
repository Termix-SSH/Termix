interface NetworkUsage {
  interfaces: Array<{
    name: string;
    ip: string;
    state: string;
    rxBytes: string | null;
    txBytes: string | null;
    rxRateBps: number | null;
    txRateBps: number | null;
  }>;
}

export interface NetworkCounters {
  rx: string;
  tx: string;
}

export function parseNetworkCounters(
  output: string,
): Map<string, NetworkCounters> {
  const counters = new Map<string, NetworkCounters>();
  for (const line of output.split("\n").slice(2)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 10) {
      counters.set(parts[0].replace(":", ""), {
        rx: parts[1],
        tx: parts[9],
      });
    }
  }
  return counters;
}

export function counterRate(
  before: string | undefined,
  after: string | undefined,
  elapsedSeconds: number,
): number | null {
  const first = Number(before);
  const second = Number(after);
  if (
    !before?.trim() ||
    !after?.trim() ||
    !Number.isFinite(elapsedSeconds) ||
    first < 0 ||
    !Number.isFinite(first) ||
    !Number.isFinite(second) ||
    second < first ||
    elapsedSeconds <= 0
  ) {
    return null;
  }
  return Math.round((second - first) / elapsedSeconds);
}

/**
 * Rate is derived from the previous poll's counters rather than a same-poll
 * double-sample, so a poll no longer has to block for a fixed settle window.
 * Keyed by host, since counters from one host are meaningless against another.
 */
interface NetworkSamples {
  counters: Map<
    number,
    { counters: Map<string, NetworkCounters>; timestamp: number }
  >;
}

export function createNetworkSamples(): NetworkSamples {
  return { counters: new Map() };
}

export function parseDarwinIfconfig(
  output: string,
): Map<string, { ip: string; state: string }> {
  const map = new Map<string, { ip: string; state: string }>();
  let current: string | null = null;
  for (const rawLine of output.split("\n")) {
    const ifaceMatch = rawLine.match(/^(\S+):\s*flags=\d+<([^>]*)>/);
    if (ifaceMatch) {
      current = ifaceMatch[1] === "lo0" ? null : ifaceMatch[1];
      if (current) {
        const state = ifaceMatch[2].includes("UP") ? "UP" : "DOWN";
        map.set(current, { ip: "", state });
      }
      continue;
    }
    if (!current) continue;
    const inetMatch = rawLine.match(/^\s+inet\s+(\d+\.\d+\.\d+\.\d+)/);
    if (inetMatch) {
      const existing = map.get(current);
      if (existing && !existing.ip) existing.ip = inetMatch[1];
    }
  }
  return map;
}

/**
 * Interfaces with an address first, in the order `ip` lists them, then the
 * rest by index. History keeps the bytes of the first one.
 */
export function readNetwork(
  text: { addrs?: string; states?: string; netdev?: string },
  hostId: number,
  samples: NetworkSamples,
  at = Date.now(),
): NetworkUsage {
  const rows = (value = "") =>
    value
      .split("\n")
      .map((line) => line.trim().split(/\s+/))
      .filter((parts) => parts.length >= 2);
  const found = new Map<string, { ip: string; state: string }>();
  for (const [name, address] of rows(text.addrs)) {
    if (!found.has(name))
      found.set(name, { ip: address.split("/")[0], state: "UNKNOWN" });
  }
  const states = rows(text.states).sort((a, b) => Number(a[0]) - Number(b[0]));
  for (const [, name, state = "unknown"] of states) {
    if (name === "lo") continue;
    found.set(name, {
      ip: found.get(name)?.ip ?? "",
      state: state.toUpperCase(),
    });
  }
  const counters = parseNetworkCounters(text.netdev ?? "");
  if (found.size === 0) {
    for (const name of counters.keys()) {
      if (name !== "lo") found.set(name, { ip: "", state: "UNKNOWN" });
    }
  }
  const previous = samples.counters.get(hostId);
  const elapsed = previous ? (at - previous.timestamp) / 1000 : 0;
  if (counters.size > 0)
    samples.counters.set(hostId, { counters, timestamp: at });
  return {
    interfaces: [...found].map(([name, { ip, state }]) => {
      const now = counters.get(name);
      const before = previous?.counters.get(name);
      return {
        name,
        ip,
        state,
        rxBytes: now?.rx ?? null,
        txBytes: now?.tx ?? null,
        rxRateBps: counterRate(before?.rx, now?.rx, elapsed),
        txRateBps: counterRate(before?.tx, now?.tx, elapsed),
      };
    }),
  };
}
