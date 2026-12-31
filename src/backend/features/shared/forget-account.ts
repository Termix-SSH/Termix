import { sql } from "drizzle-orm";
import { runStatement } from "../../crypto/migration/raw-rows.js";
import { pluginEvents, TOPICS } from "../../plugins/events.js";
import type { FeatureContext } from "../types.js";

/** Runs when an account is deleted. */
export function onAccountDeleted(
  ctx: Pick<FeatureContext, "disposables">,
  forget: (userId: string) => Promise<void>,
): void {
  ctx.disposables.add(
    pluginEvents.on(TOPICS.userDeleted, async (payload) => {
      const userId = (payload as { userId?: unknown } | null)?.userId;
      if (typeof userId === "string") await forget(userId);
    }),
    "deleted accounts",
  );
}

/** A column that only says who did something, and what it holds for nobody. */
interface WhoColumn {
  table: string;
  column: string;
  nobody: "" | null;
}

/** Takes the id of a deleted account out of these columns. */
export function forgetWhoItWas(
  ctx: Pick<FeatureContext, "disposables">,
  columns: WhoColumn[],
): void {
  onAccountDeleted(ctx, async (userId) => {
    for (const { table, column, nobody } of columns) {
      const name = sql.identifier(column);
      await runStatement(
        sql`UPDATE ${sql.identifier(table)} SET ${name} = ${nobody} WHERE ${name} = ${userId}`,
      );
    }
  });
}
