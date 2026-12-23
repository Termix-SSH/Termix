/**
 * The SDK's mock ctx as a built-in feature's context. Member names are the
 * same; only the tables and the database handle come without a promise.
 */

import type { MockPluginContext } from "../../plugins/sdk/testing.js";
import { buildTable } from "../../plugins/sdk/table-builder.js";
import type { PortableDatabase } from "../../database/repositories/database-context.js";
import type { FeatureContext } from "../../features/types.js";

export async function featureContextOf(
  mock: Pick<MockPluginContext, "ctx">,
): Promise<FeatureContext> {
  const { ctx } = mock;
  const client = await ctx.db.client<PortableDatabase>().catch(() => null);
  return {
    ...ctx,
    id: ctx.pluginId,
    db: {
      dialect: ctx.db.dialect,
      persist: ctx.db.persist,
      define: (definition: Parameters<typeof buildTable>[1]) =>
        buildTable(ctx.pluginId, definition),
      client: () => client,
    },
  } as unknown as FeatureContext;
}
