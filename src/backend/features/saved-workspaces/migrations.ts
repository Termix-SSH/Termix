import type { FeatureMigrations } from "../migrations.js";

export const migrations: FeatureMigrations = {
  sqlite: [
    {
      id: "0001_workspaces",
      sql: `CREATE TABLE IF NOT EXISTS "p_saved_workspaces_workspaces" (
  "id" integer PRIMARY KEY AUTOINCREMENT,
  "user_id" text NOT NULL,
  "name" text NOT NULL,
  "payload" text NOT NULL,
  "sort_order" integer NOT NULL DEFAULT 0,
  "sync_id" text UNIQUE,
  "created_at" text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "idx_p_saved_workspaces_user" ON "p_saved_workspaces_workspaces" ("user_id");
`,
    },
  ],
  postgres: [
    {
      id: "0001_workspaces",
      sql: `CREATE TABLE IF NOT EXISTS "p_saved_workspaces_workspaces" (
  "id" serial PRIMARY KEY,
  "user_id" varchar(255) NOT NULL,
  "name" varchar(80) NOT NULL,
  "payload" text NOT NULL,
  "sort_order" integer NOT NULL DEFAULT 0,
  "sync_id" varchar(255) UNIQUE,
  "created_at" text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" text NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "idx_p_saved_workspaces_user" ON "p_saved_workspaces_workspaces" ("user_id");
`,
    },
  ],
  mysql: [
    {
      id: "0001_workspaces",
      sql: `CREATE TABLE IF NOT EXISTS \`p_saved_workspaces_workspaces\` (
  \`id\` int AUTO_INCREMENT PRIMARY KEY,
  \`user_id\` varchar(255) NOT NULL,
  \`name\` varchar(80) NOT NULL,
  \`payload\` longtext NOT NULL,
  \`sort_order\` int NOT NULL DEFAULT 0,
  \`sync_id\` varchar(255) UNIQUE,
  \`created_at\` text NOT NULL DEFAULT (CURRENT_TIMESTAMP),
  \`updated_at\` text NOT NULL DEFAULT (CURRENT_TIMESTAMP),
  FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE
);
CREATE INDEX \`idx_p_saved_workspaces_user\` ON \`p_saved_workspaces_workspaces\` (\`user_id\`);
`,
    },
  ],
};
