/** Which address a guest is reached on. */

import { guestPath, pveshGet, type Guest, type PveshRunner } from "./pvesh.js";

const LIVE_MS = 12_000;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

type Row = Record<string, unknown>;

const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? (value as Row[]) : [];

const usable = (ip: unknown): ip is string =>
  typeof ip === "string" && IPV4.test(ip) && !ip.startsWith("127.");

/** The addresses with a preferred start first, in the order given. */
export function bestFirst(ips: string[], prefixes: string[]): string[] {
  const rank = (ip: string) => {
    const at = prefixes.findIndex((prefix) => ip.startsWith(prefix));
    return at === -1 ? prefixes.length : at;
  };
  return [...new Set(ips)].sort((a, b) => rank(a) - rank(b));
}

function configAddresses(config: Row): string[] {
  return Object.entries(config).flatMap(([key, value]) => {
    if (!/^net\d+$/.test(key) || typeof value !== "string") return [];
    const ip = value.match(/(?:^|,)ip=(\d{1,3}(?:\.\d{1,3}){3})/)?.[1];
    return usable(ip) ? [ip] : [];
  });
}

export async function containerAddresses(
  run: PveshRunner,
  guest: Guest,
  prefixes: string[],
): Promise<string[]> {
  const path = guestPath(guest);
  const fixed = bestFirst(
    await pveshGet<Row>(run, `${path}/config`).then(configAddresses, () => []),
    prefixes,
  );
  const preferred =
    prefixes.length === 0 || prefixes.some((p) => fixed[0]?.startsWith(p));
  if (guest.status !== "running" || (fixed.length > 0 && preferred)) {
    return fixed;
  }
  // DHCP, or a fixed address outside the preferred ones that may sit next to
  // a DHCP one inside them. Only the running container knows those.
  const live = await pveshGet<unknown>(run, `${path}/interfaces`, LIVE_MS).then(
    (data) =>
      rows(data).flatMap((entry) => {
        const ip =
          entry.name !== "lo" && typeof entry.inet === "string"
            ? entry.inet.split("/")[0]
            : null;
        return usable(ip) ? [ip] : [];
      }),
    () => [],
  );
  return bestFirst([...fixed, ...live], prefixes);
}

/** What the guest agent says. Without the agent nothing knows. */
export async function vmAddresses(
  run: PveshRunner,
  guest: Guest,
  prefixes: string[],
): Promise<string[]> {
  if (guest.status !== "running") return [];
  const data = await pveshGet<unknown>(
    run,
    `${guestPath(guest)}/agent/network-get-interfaces`,
    LIVE_MS,
  ).catch(() => null);
  const interfaces = rows(
    data && !Array.isArray(data) ? (data as Row).result : data,
  );
  return bestFirst(
    interfaces
      .filter((entry) => entry.name !== "lo")
      .flatMap((entry) => rows(entry["ip-addresses"]))
      .map((entry) => entry["ip-address"])
      .filter(usable),
    prefixes,
  );
}

/** The VM's system as its settings in Proxmox say, like win11 or l26. */
export async function isWindows(
  run: PveshRunner,
  guest: Guest,
): Promise<boolean> {
  const config = await pveshGet<Row>(run, `${guestPath(guest)}/config`).catch(
    () => ({}) as Row,
  );
  return typeof config.ostype === "string" && config.ostype.startsWith("w");
}
