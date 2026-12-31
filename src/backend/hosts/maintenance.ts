/**
 * When a host is under planned maintenance. Online history leaves that time
 * out of its numbers. Whatever keeps the windows registers here. A restart
 * from Termix is planned too.
 */

export interface MaintenanceWindow {
  /** Epoch milliseconds. */
  from: number;
  to: number;
}

/** Every host that has windows, with its windows. */
export type MaintenanceSource = (
  hostIds: number[],
  from: number,
  to: number,
) => Promise<Map<number, MaintenanceWindow[]>>;

const sources = new Set<MaintenanceSource>();

export function provideMaintenanceWindows(
  source: MaintenanceSource,
): () => void {
  sources.add(source);
  return () => void sources.delete(source);
}

export async function maintenanceWindows(
  hostIds: number[],
  from: number,
  to: number,
): Promise<Map<number, MaintenanceWindow[]>> {
  const all = new Map<number, MaintenanceWindow[]>();
  const found = await Promise.all(
    [...sources].map((source) => source(hostIds, from, to)),
  );
  for (const [hostId, windows] of found.flatMap((map) => [...map])) {
    all.set(hostId, [...(all.get(hostId) ?? []), ...windows]);
  }
  return all;
}

/** Hosts someone just told to restart or shut down, and until when. */
const planned = new Map<number, number>();

/** Alerts stay quiet about this host until then. Null ends it. */
export function planOutage(hostId: number, until: number | null): void {
  if (until === null) planned.delete(hostId);
  else planned.set(hostId, until);
}

export function outagePlanned(hostId: number, now = Date.now()): boolean {
  const until = planned.get(hostId);
  if (until === undefined) return false;
  if (now < until) return true;
  planned.delete(hostId);
  return false;
}
