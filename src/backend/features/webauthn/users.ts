import { eq } from "drizzle-orm";
import { users } from "../../database/db/schema.js";
import type { FeatureContext } from "../types.js";

export async function findUser(
  ctx: Pick<FeatureContext, "db">,
  column: "id" | "username",
  value: string,
): Promise<{ id: string; username: string } | null> {
  const rows = await ctx.db
    .client()
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users[column], value))
    .limit(1);
  return rows[0] ?? null;
}
