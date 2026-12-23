/**
 * When a host is under planned maintenance. Online history leaves that time
 * out of its numbers. Whatever keeps the windows registers here.
 */

export interface MaintenanceWindow {
  /** Epoch milliseconds. */
  from: number;
  to: number;
}

export type MaintenanceSource = (
  hostId: number,
  from: number,
  to: number,
) => Promise<MaintenanceWindow[]>;

const sources = new Set<MaintenanceSource>();

export function provideMaintenanceWindows(
  source: MaintenanceSource,
): () => void {
  sources.add(source);
  return () => void sources.delete(source);
}

export async function maintenanceWindows(
  hostId: number,
  from: number,
  to: number,
): Promise<MaintenanceWindow[]> {
  const lists = await Promise.all(
    [...sources].map((source) => source(hostId, from, to)),
  );
  return lists.flat();
}
