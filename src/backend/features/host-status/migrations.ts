import type { FeatureMigrations } from "../migrations.js";

export const migrations: FeatureMigrations = {
  sqlite: [
    {
      id: "0001_status_changes",
      sql: 'CREATE TABLE IF NOT EXISTS "p_host_status_changes" (\n  "id" integer PRIMARY KEY AUTOINCREMENT,\n  "host_id" integer NOT NULL,\n  "ts" text NOT NULL DEFAULT CURRENT_TIMESTAMP,\n  "state" text NOT NULL,\n  "down_share" real,\n  FOREIGN KEY ("host_id") REFERENCES "ssh_data" ("id") ON DELETE CASCADE\n);\nCREATE INDEX IF NOT EXISTS "idx_p_host_status_changes_host_ts" ON "p_host_status_changes" ("host_id", "ts");\n',
    },
  ],
  postgres: [
    {
      id: "0001_status_changes",
      sql: 'CREATE TABLE IF NOT EXISTS "p_host_status_changes" (\n  "id" serial PRIMARY KEY,\n  "host_id" integer NOT NULL,\n  "ts" varchar(255) NOT NULL DEFAULT CURRENT_TIMESTAMP,\n  "state" varchar(16) NOT NULL,\n  "down_share" double precision,\n  FOREIGN KEY ("host_id") REFERENCES "ssh_data" ("id") ON DELETE CASCADE\n);\nCREATE INDEX IF NOT EXISTS "idx_p_host_status_changes_host_ts" ON "p_host_status_changes" ("host_id", "ts");\n',
    },
  ],
  mysql: [
    {
      id: "0001_status_changes",
      sql: "CREATE TABLE IF NOT EXISTS `p_host_status_changes` (\n  `id` int AUTO_INCREMENT PRIMARY KEY,\n  `host_id` int NOT NULL,\n  `ts` varchar(255) NOT NULL DEFAULT (CURRENT_TIMESTAMP),\n  `state` varchar(16) NOT NULL,\n  `down_share` double,\n  FOREIGN KEY (`host_id`) REFERENCES `ssh_data` (`id`) ON DELETE CASCADE\n);\nCREATE INDEX `idx_p_host_status_changes_host_ts` ON `p_host_status_changes` (`host_id`, `ts`);\n",
    },
  ],
};
