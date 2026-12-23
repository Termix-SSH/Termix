import { prefixedTableName } from "@termix-ssh/plugin-sdk/db";
import { checkPluginSql } from "../sql-guard.js";
import { runPluginSql, runPluginSqlBatch } from "../db-exec.js";
import { SandboxError, type SpecialCtx } from "../bridge-values.js";
import { BridgeCore } from "../bridge-core.js";

export function installDatabaseCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;
  const ctx = bridge.ctx as unknown as SpecialCtx;

  // Database: tables are built in the child from the same definition;
  // every statement comes back here and is checked against the plugin's
  // own tables.
  endpoint.handle("db.define", async ([definition]) => {
    const table = await ctx.db.define(definition);
    const name = (definition as { name: string }).name;
    const physical = prefixedTableName(bridge.pluginId, name).toLowerCase();
    bridge.ownTables.add(physical);
    bridge.tablesByName.set(physical, table);
    return true;
  });
  endpoint.handle("db.client", async () => {
    // Runs the capability check and the audit line; the client stays here.
    await ctx.db.client();
    return true;
  });
  endpoint.handle("db.refs", async () => {
    const refs = await ctx.db.refs();
    const { getTableName } = await import("drizzle-orm");
    for (const table of Object.values(refs)) {
      const name = getTableName(
        table as Parameters<typeof getTableName>[0],
      ).toLowerCase();
      bridge.refTables.add(name);
      bridge.tablesByName.set(name, table);
    }
    return Object.keys(refs);
  });
  endpoint.handle("db.query", async ([sql, params, method]) => {
    guardSql(bridge, String(sql));
    return runPluginSql(
      bridge.dialect,
      String(sql),
      Array.isArray(params) ? params : [],
      String(method),
    );
  });
  endpoint.handle("db.batch", async ([statements]) => {
    if (!Array.isArray(statements) || statements.length > 500) {
      throw new SandboxError(
        "A batch takes 1 to 500 statements",
        "SANDBOX_SQL",
        400,
      );
    }
    const list = statements.map((raw) => {
      const item = raw as {
        sql?: unknown;
        params?: unknown;
        method?: unknown;
      };
      const sql = String(item.sql ?? "");
      guardSql(bridge, sql);
      return {
        sql,
        params: Array.isArray(item.params) ? item.params : [],
        method: String(item.method ?? "run"),
      };
    });
    return runPluginSqlBatch(bridge.dialect, list);
  });
}

function guardSql(bridge: BridgeCore, sql: string): void {
  const verdict = checkPluginSql(
    sql,
    { own: bridge.ownTables, readOnly: bridge.refTables },
    bridge.dialect,
  );
  if (!verdict.ok) {
    bridge.log(`[sandbox] ${bridge.pluginId} sql refused: ${verdict.reason}`);
    throw new SandboxError(
      `Query refused: ${verdict.reason}`,
      "SANDBOX_SQL",
      400,
    );
  }
}
