import type { DatabaseDialect } from "../database/db/dialect.js";

/** Migration SQL per dialect, the same text the plugin shipped as files. */
export type FeatureMigrations = Record<
  DatabaseDialect,
  ReadonlyArray<{ id: string; sql: string }>
>;
