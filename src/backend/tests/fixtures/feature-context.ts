/**
 * The SDK's mock ctx as a built-in feature's context. Member names are the
 * same; only the tables and the database handle come without a promise.
 */

import type { MockPluginContext } from "../../plugins/sdk/testing.js";
import type { PluginDatabase } from "../../plugins/sdk/backend.js";
import { buildTable } from "../../plugins/sdk/table-builder.js";
import type { PortableDatabase } from "../../database/repositories/database-context.js";
import type { FeatureContext, FeatureDatabase } from "../../features/types.js";

export async function featureDbOf(
  featureId: string,
  db: PluginDatabase,
): Promise<FeatureDatabase> {
  const client = await db.client<PortableDatabase>().catch(() => null);
  return {
    dialect: db.dialect,
    persist: () => db.persist(),
    define: (definition) => buildTable(featureId, definition) as never,
    client: () => client as PortableDatabase,
  };
}

export async function featureContextOf(
  mock: Pick<MockPluginContext, "ctx">,
): Promise<FeatureContext> {
  const { ctx } = mock;
  return {
    ...ctx,
    id: ctx.pluginId,
    db: await featureDbOf(ctx.pluginId, ctx.db),
  } as unknown as FeatureContext;
}
