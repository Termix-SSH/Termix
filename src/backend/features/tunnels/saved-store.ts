import { and, eq } from "drizzle-orm";
import type { TunnelConnection } from "./types.js";
import { readTunnelConnections } from "./connections.js";
import type { FeatureDatabase, FeatureTable } from "../types.js";
import type { SshTunnelsRow } from "./tables.js";

export interface SavedTunnels {
  hostId: number;
  userId: string;
  connections: TunnelConnection[];
}

export type SavedTunnelStore = ReturnType<typeof createSavedTunnelStore>;

/** Each host's saved server tunnels, one row per host. */
export function createSavedTunnelStore(
  db: FeatureDatabase,
  table: FeatureTable<SshTunnelsRow>,
  onSaved?: (hostId: number, connections: TunnelConnection[]) => Promise<void>,
) {
  const toSaved = (
    row: Pick<SshTunnelsRow, "hostId" | "userId" | "connections">,
  ): SavedTunnels => ({
    hostId: row.hostId,
    userId: row.userId,
    connections: readTunnelConnections(row.connections),
  });

  return {
    async get(hostId: number): Promise<SavedTunnels | null> {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(table)
        .where(eq(table.hostId, hostId))
        .limit(1);
      return rows[0] ? toSaved(rows[0]) : null;
    },

    async listAll(): Promise<SavedTunnels[]> {
      const drizzle = db.client();
      return (await drizzle.select().from(table)).map(toSaved);
    },

    async listForUser(userId: string): Promise<SavedTunnels[]> {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(table)
        .where(eq(table.userId, userId));
      return rows.map(toSaved);
    },

    /** Replaces a host's list. An empty list removes the row. */
    async set(
      hostId: number,
      userId: string,
      connections: TunnelConnection[],
      now = new Date().toISOString(),
    ): Promise<void> {
      const drizzle = db.client();
      const existing = await drizzle
        .select({ id: table.id })
        .from(table)
        .where(eq(table.hostId, hostId))
        .limit(1);
      if (connections.length === 0) {
        if (existing[0]) {
          await drizzle.delete(table).where(eq(table.hostId, hostId));
        }
      } else if (existing[0]) {
        await drizzle
          .update(table)
          .set({
            userId,
            connections: JSON.stringify(connections),
            updatedAt: now,
          })
          .where(and(eq(table.hostId, hostId)));
      } else {
        await drizzle.insert(table).values({
          hostId,
          userId,
          connections: JSON.stringify(connections),
          updatedAt: now,
        });
      }
      await db.persist();
      await onSaved?.(hostId, connections);
    },
  };
}
