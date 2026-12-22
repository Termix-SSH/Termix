/**
 * A fake source and a small ctx.hosts over a real SQLite database, so the
 * foreign keys and link rows are the real ones.
 */

import { eq } from "drizzle-orm";
import { vi } from "vitest";
import { hosts as hostTable } from "../../../database/db/schema.js";
import { HostSourceRepository } from "../../../database/repositories/host-source-repository.js";
import type { DatabaseContext } from "../../../database/repositories/database-context.js";
import type { HostSourceRecord } from "../../../database/repositories/host-source-repository.js";
import type {
  PluginHostRecord,
  PluginHosts,
} from "../../../plugins/sdk/backend.js";
import {
  reconcile,
  type SyncResult,
} from "../../../hosts/sources/reconcile.js";
import type {
  SourceMachine,
  SourceMachines,
  SourceType,
} from "../../../hosts/sources/types.js";
import { TestSqliteDatabase } from "../../database/repositories/test-support.js";

export const USER = "user-1";

type Settings = Record<string, Record<string, unknown>>;

export function fakeHosts(
  context: DatabaseContext,
  settings = new Map<number, Settings>(),
  featureId = "fake",
) {
  const db = context.drizzle;
  const record = (row: typeof hostTable.$inferSelect): PluginHostRecord =>
    ({
      ...row,
      jumpHosts: JSON.parse(row.jumpHosts ?? "[]"),
      pluginSettings: settings.get(row.id)?.[featureId] ?? {},
    }) as unknown as PluginHostRecord;
  const columns = (input: Record<string, unknown>) => {
    const { pluginSettings, tags, jumpHosts, ...rest } = input;
    void pluginSettings;
    return {
      ...rest,
      ...(jumpHosts ? { jumpHosts: JSON.stringify(jumpHosts) } : {}),
      ...(tags === undefined
        ? {}
        : { tags: Array.isArray(tags) ? tags.join(",") : (tags as string) }),
      // Core clears the folder of a host that gets a parent.
      ...(typeof rest.parentHostId === "number" ? { folder: null } : {}),
    };
  };
  const keep = (id: number, input: Record<string, unknown>) => {
    const all = settings.get(id) ?? {};
    for (const [plugin, values] of Object.entries(
      (input.pluginSettings ?? {}) as Settings,
    )) {
      all[plugin] = { ...all[plugin], ...values };
    }
    settings.set(id, all);
  };
  const api = {
    listOwned: vi.fn(async () =>
      (await db.select().from(hostTable).where(eq(hostTable.userId, USER))).map(
        record,
      ),
    ),
    create: vi.fn(async (input: Record<string, unknown>) => {
      const [row] = await db
        .insert(hostTable)
        .values({ ...columns(input), userId: USER } as never)
        .returning();
      keep(row.id, input);
      return record(row);
    }),
    update: vi.fn(async (id: number, input: Record<string, unknown>) => {
      keep(id, input);
      const values = columns(input);
      if (Object.keys(values).length > 0) {
        await db.update(hostTable).set(values).where(eq(hostTable.id, id));
      }
      const [row] = await db
        .select()
        .from(hostTable)
        .where(eq(hostTable.id, id));
      return row ? record(row) : null;
    }),
    delete: vi.fn(async (id: number) => {
      await db.delete(hostTable).where(eq(hostTable.id, id));
      return true;
    }),
  };
  return {
    api,
    settings,
    hosts: api as unknown as PluginHosts,
    async all() {
      return db.select().from(hostTable).orderBy(hostTable.id);
    },
    async byName(name: string) {
      return (await this.all()).find((host) => host.name === name);
    },
    async edit(id: number, values: Partial<typeof hostTable.$inferSelect>) {
      await db.update(hostTable).set(values).where(eq(hostTable.id, id));
    },
    async addByHand(values: Partial<typeof hostTable.$inferSelect>) {
      const [row] = await db
        .insert(hostTable)
        .values({
          userId: USER,
          port: 22,
          username: "me",
          authType: "password",
          ip: "10.9.9.9",
          ...values,
        })
        .returning();
      return row;
    },
  };
}

export function machine(
  id: string,
  values: Partial<SourceMachine> = {},
): SourceMachine {
  return {
    id,
    name: `m-${id}`,
    addresses: [`10.0.0.${id}`],
    system: "linux",
    state: "running",
    tags: ["fake", `id-${id}`],
    ...values,
  };
}

export async function setUp(featureId = "fake") {
  const adapter = new TestSqliteDatabase("sqlite");
  const context = await adapter.connect();
  await adapter.exec(`
    INSERT INTO users (id, username, password_hash)
    VALUES ('user-1', 'alice', 'hash'), ('user-2', 'bob', 'hash');
  `);
  const store = new HostSourceRepository(context);
  const fake = fakeHosts(context, undefined, featureId);
  const type: SourceType = {
    id: "fake",
    featureId: "fake",
    nameKey: "fake.name",
    fields: [],
    goneTag: "fake-gone",
    hosts: fake.hosts,
    list: async () => ({ machines: [] }),
  };

  const addSource = (values: Partial<HostSourceRecord> = {}) =>
    store.create({
      userId: USER,
      type: "fake",
      name: "Lab",
      config: "{}",
      authType: "none",
      placement: "folder",
      keepInSync: true,
      intervalMinutes: 60,
      onGone: "keep",
      ...values,
    });

  const errors: unknown[] = [];
  const sync = async (
    source: HostSourceRecord,
    listing: SourceMachines | SourceMachine[],
    options: { picks?: string[]; type?: Partial<SourceType> } = {},
  ): Promise<SyncResult> => {
    const current = (await store.findForUser(USER, source.id))!;
    const found = Array.isArray(listing) ? { machines: listing } : listing;
    const scope = found.scope ?? null;
    await store.update(USER, source.id, { scope });
    return reconcile({
      source: { ...current, scope },
      config: {},
      type: { ...type, ...options.type },
      listing: found,
      store,
      picks: options.picks ? new Set(options.picks) : undefined,
      onError: (_name, error) => errors.push(error),
    });
  };
  return { adapter, context, store, fake, type, addSource, sync, errors };
}
