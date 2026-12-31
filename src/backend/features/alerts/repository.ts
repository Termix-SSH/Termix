import { eq } from "drizzle-orm";
import type { FeatureDatabase } from "../types.js";
import { channelRepository, type Sealer } from "./channel-repository.js";
import { itemRepository } from "./item-repository.js";
import { problemRepository } from "./problem-repository.js";
import { ruleRepository } from "./rule-repository.js";
import {
  channels as channelsDef,
  dismissed as dismissedDef,
  followups as followupsDef,
  held as heldDef,
  items as itemsDef,
  maintenance as maintenanceDef,
  rules as rulesDef,
} from "./tables.js";

export type { DeliverableChannel } from "./channel-repository.js";

export type AlertsRepository = Awaited<
  ReturnType<typeof createAlertsRepository>
>;

export async function createAlertsRepository(
  db: FeatureDatabase,
  secrets: Sealer,
) {
  const tables = [
    itemsDef,
    rulesDef,
    channelsDef,
    dismissedDef,
    heldDef,
    followupsDef,
    maintenanceDef,
  ].map((def) => db.define<{ id: number; userId: string }>(def));
  const rules = ruleRepository(db);

  return {
    ...channelRepository(db, secrets, rules.listRules),
    ...itemRepository(db),
    ...problemRepository(db),
    ...rules,

    /** A user's data was wiped: nothing of theirs stays. */
    async wipeUser(userId: string): Promise<void> {
      const drizzle = db.client();
      for (const table of tables) {
        await drizzle.delete(table).where(eq(table.userId, userId));
      }
    },
  };
}
