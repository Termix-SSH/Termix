import { eq } from "drizzle-orm";
import type { FeatureContext, FeatureTable } from "../types.js";

/** The columns both provider tables have. */
interface ProviderColumns {
  id: number;
  name: string;
  enabled: boolean;
  displayOrder: number;
  config: string;
  updatedAt: string;
}

/** Changing and removing a saved sign in provider, for LDAP and SSO alike. */
export function providerRowWrites<Row extends ProviderColumns>(
  ctx: FeatureContext,
  table: FeatureTable<Row>,
  sealConfig: (config: Record<string, unknown>) => Promise<string>,
  findRow: (id: number) => Promise<Row | null>,
) {
  const rows = table as unknown as FeatureTable<ProviderColumns>;
  return {
    async update(
      id: number,
      values: Partial<{
        name: string;
        enabled: boolean;
        displayOrder: number;
        config: Record<string, unknown>;
        /** SSO only. */
        legacyCallback: boolean;
      }>,
    ): Promise<Row | null> {
      const drizzle = ctx.db.client();
      const { config, ...rest } = values;
      await drizzle
        .update(rows)
        .set({
          ...rest,
          ...(config ? { config: await sealConfig(config) } : {}),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(rows.id, id));
      return findRow(id);
    },

    async remove(id: number): Promise<void> {
      const drizzle = ctx.db.client();
      await drizzle.delete(rows).where(eq(rows.id, id));
    },
  };
}
