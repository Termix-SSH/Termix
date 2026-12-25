/**
 * When a host is under planned maintenance. Online history leaves that time
 * out of its numbers. Whatever keeps the windows registers here.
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
