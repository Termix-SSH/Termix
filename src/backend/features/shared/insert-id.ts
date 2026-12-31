import { insertedId } from "../../database/repositories/mutation-result.js";
import type { FeatureDatabase, FeatureTable } from "../types.js";

/** Inserts one row and returns its id. MySQL has no RETURNING. */
export async function insertId(
  db: FeatureDatabase,
  table: FeatureTable<{ id: number }>,
  values: Record<string, unknown>,
): Promise<number> {
  const insert = db.client().insert(table).values(values);
  const id = insertedId(
    await (db.dialect === "mysql"
      ? insert
      : insert.returning({ id: table.id })),
  );
  if (id === null) throw new Error("The database gave no id for a new row");
  return id;
}
