import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import type { PluginTableDefinition } from "@termix-ssh/plugin-sdk/db";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { resolveDatabaseDialect } from "../database/db/dialect.js";
import type { createAuditCall } from "./audit-calls.js";
import { guarded } from "./ctx-guard.js";
import { createOwnKv, ownDataDir } from "./own-api.js";
import { assertCapability } from "./permissions.js";

/** What a plugin keeps: its key value store, its files and its tables. */
export function createPluginStore(
  manifest: PluginManifest,
  audit: ReturnType<typeof createAuditCall>,
): Pick<PluginContext, "kv" | "files" | "db"> {
  const pluginId = manifest.id;
  const ownKv = createOwnKv(pluginId);

  const kvGet = guarded(manifest, "kv:own", ownKv.get, {
    action: "kv_get",
    once: true,
  });
  const kvSet = guarded(manifest, "kv:own", ownKv.set, { action: "kv_set" });
  const kvDelete = guarded(manifest, "kv:own", ownKv.delete, {
    action: "kv_delete",
  });
  const kvList = guarded(manifest, "kv:own", ownKv.list, {
    action: "kv_list",
    once: true,
  });

  const filesDataDir = guarded(
    manifest,
    "files:own",
    () => ownDataDir(pluginId),
    { action: "files_data_dir", once: true },
  );

  // Audited once per variable: a plugin may read its file every few seconds.
  const envFilesAudited = new Set<string>();
  const filesReadEnvFile = async (name: string) => {
    const { readPluginEnvFile } = await import("./env-files.js");
    const result = await readPluginEnvFile(manifest, String(name));
    if (!envFilesAudited.has(name)) {
      envFilesAudited.add(name);
      void audit("files_read_env_file", `read the file named in ${name}`, {
        success: true,
      });
    }
    return result;
  };

  const filesReadSecret = guarded(
    manifest,
    "config:secrets",
    async (ref: { env: string } | { file: string }) => {
      const { readConfigSecret } = await import("./env-files.js");
      return readConfigSecret(ref);
    },
    {
      action: "files_read_secret",
      details: () => "read a secret named in a config file",
      once: true,
    },
  );

  const dbDefine = guarded(
    manifest,
    "db:own",
    async (definition: PluginTableDefinition) => {
      const { registerTable } = await import("./data.js");
      return registerTable(pluginId, definition);
    },
    { action: "db_define", details: () => "table definition registered" },
  );

  const dbClient = guarded(
    manifest,
    "db:own",
    async () => {
      const { getDb } = await import("../database/db/connection.js");
      return getDb();
    },
    { action: "db_client", once: true },
  );

  const dbRefs = guarded(
    manifest,
    "db:core-refs",
    async () => {
      // Read-only by convention, not by engine: a plugin holding these can
      // write through them, which is why the capability is rated high. The
      // audit line is the record that it asked.
      const schema = await import("../database/db/schema.js");
      return {
        users: schema.users,
        hosts: schema.hosts,
        roles: schema.roles,
        userRoles: schema.userRoles,
      };
    },
    { action: "db_refs", once: true },
  );

  return {
    db: {
      define: (definition) => dbDefine(definition) as never,
      client: () => dbClient() as never,
      refs: () => dbRefs() as never,
      // Every statement or none. The plugin's own process sends these to core,
      // which checks each one (sandbox/bridge.ts).
      batch: async (queries) => {
        await assertCapability(pluginId, "db:own", manifest.capabilities);
        const { runPluginSqlBatch } = await import("./sandbox/db-exec.js");
        await runPluginSqlBatch(
          resolveDatabaseDialect(),
          queries.map((query) => {
            const { sql, params } = query.toSQL();
            return { sql, params, method: "run" };
          }),
        );
      },
      // Every write is on disk already. Kept for plugins that still call it.
      persist: () =>
        assertCapability(pluginId, "db:own", manifest.capabilities),
      get dialect() {
        return resolveDatabaseDialect();
      },
    },

    kv: {
      get: (key) => kvGet(key),
      set: (key, value) => kvSet(key, value),
      delete: (key) => kvDelete(key),
      list: () => kvList(),
    },

    files: {
      dataDir: () => filesDataDir(),
      readEnvFile: (name) => filesReadEnvFile(name),
      readSecret: (ref) => filesReadSecret(ref),
    },
  };
}
