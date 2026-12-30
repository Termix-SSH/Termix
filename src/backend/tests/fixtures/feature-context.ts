/**
 * The SDK's mock ctx as a built-in feature's context. Member names are the
 * same; only the tables and the database handle come without a promise.
 */

import type { MockPluginContext } from "../../plugins/sdk/testing.js";
import type { PluginDatabase } from "../../plugins/sdk/backend.js";
import { buildTable } from "../../plugins/sdk/table-builder.js";
import type { PortableDatabase } from "../../database/repositories/database-context.js";
import type { FeatureContext, FeatureDatabase } from "../../features/types.js";
import type { SavedScheduleOptions } from "../../schedule/saved-schedules.js";
import { fakeSavedSchedules } from "./saved-schedules.js";

export async function featureDbOf(
  featureId: string,
  db: PluginDatabase,
): Promise<FeatureDatabase> {
  const client = await db.client<PortableDatabase>().catch(() => null);
  return {
    dialect: db.dialect,
    define: (definition) => buildTable(featureId, definition) as never,
    client: () => client as PortableDatabase,
  };
}

type Access = (id: number, level: never) => Promise<{ hasAccess: boolean }>;

/** ctx.hosts.withAccess for a fake that only has checkAccess. */
function withAccessOf(hosts: { checkAccess: Access }) {
  return async (ids: Iterable<number>, level = "connect") => {
    const seen = new Set<number>();
    for (const id of ids) {
      const access = await hosts.checkAccess(id, level as never);
      if (access.hasAccess) seen.add(id);
    }
    return seen;
  };
}

export async function featureContextOf(
  mock: Pick<MockPluginContext, "ctx"> &
    Partial<Pick<MockPluginContext, "auth">>,
  {
    savedSchedules,
  }: Pick<
    ReturnType<typeof fakeSavedSchedules>,
    "savedSchedules"
  > = fakeSavedSchedules(),
): Promise<FeatureContext> {
  const { ctx } = mock;
  if (ctx.auth?.loginRateLimit) {
    const { isLocked, recordFailure } = ctx.auth.loginRateLimit;
    // The mock answers after one tick, so tries at the same moment queue here.
    let last: Promise<unknown> = Promise.resolve();
    Object.assign(ctx.auth.loginRateLimit, {
      begin: (ip: string, key: string) => {
        const lock = last.then(async () => {
          const status = await isLocked(ip, key);
          if (!status.locked) await recordFailure(ip, key);
          return status;
        });
        last = lock;
        return lock;
      },
      forgive: async (ip: string, key: string) => {
        const failures = mock.auth?.loginFailures;
        const id = `${ip}|${key}`;
        const left = (failures?.get(id) ?? 0) - 1;
        if (left > 0) failures?.set(id, left);
        else failures?.delete(id);
      },
    });
  }
  return {
    ...ctx,
    id: ctx.pluginId,
    db: await featureDbOf(ctx.pluginId, ctx.db),
    // Tests change these after activation, so each call reads them again.
    settings: Object.assign(ctx.settings, {
      hostValuesFor: async (userId: string, hostId?: number) =>
        hostId === undefined
          ? {
              ...(await ctx.settings.getAll("host")),
              ...(await ctx.settings.getAll("user", userId)),
            }
          : ctx.settings.getAll("host", hostId),
      getAllForHosts: async (ids: number[]) =>
        new Map(
          await Promise.all(
            ids.map(
              async (id) =>
                [id, await ctx.settings.getAll("host", id)] as const,
            ),
          ),
        ),
    }),
    hosts: Object.assign(ctx.hosts, { withAccess: withAccessOf(ctx.hosts) }),
    schedule: {
      ...ctx.schedule,
      saved: (name: string, options: SavedScheduleOptions) => {
        const { schedule, stop } = savedSchedules.register(name, options);
        ctx.disposables.add(stop);
        return schedule;
      },
    },
  } as unknown as FeatureContext;
}
