/**
 * The raw statements the ssh-cert migration sends, compiled for MySQL and
 * Postgres. There is no MySQL server in unit tests, so this checks what
 * would reach one: quoting, placeholders and no engine specific syntax.
 */

import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as unknown[]);

vi.mock("../../crypto/migration/raw-rows.js", () => ({
  selectRows: async (query: unknown) => {
    sent.push(query);
    const text = JSON.stringify(query);
    if (text.includes("COUNT(*)")) return [{ count: 1 }];
    if (text.includes("FROM users")) return [{ id: "admin" }];
    if (text.includes("p_vault_profiles")) {
      const made = sent.some((one) => JSON.stringify(one).includes("INSERT"));
      return made ? [{ id: 3 }] : [];
    }
    return [{ id: 1 }];
  },
  runStatement: async (query: unknown) => {
    sent.push(query);
  },
}));

const settings: Record<string, string> = {
  caUrl: JSON.stringify("https://ca.lan:9000"),
  fingerprint: JSON.stringify("ab".repeat(32)),
  provisioner: JSON.stringify("oidc"),
  privateEndpoints: JSON.stringify("idp.lan"),
};
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginSettingsRepository: () => ({
    get: async (pluginId: string, _scope: string, _id: null, key: string) =>
      pluginId === "step-ca" && settings[key] ? { value: settings[key] } : null,
    set: async () => undefined,
  }),
  createCurrentPluginStorageRepository: () => ({
    get: async () => null,
    set: async () => undefined,
  }),
}));
vi.mock("../../plugins/settings.js", () => ({
  setSetting: async () => null,
}));
vi.mock("../../hosts/defaults/overrides.js", () => ({
  changeHostOverrides: async () => undefined,
}));
vi.mock("../../logging/logger.js", () => ({
  databaseLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { runSshCertMigration } from "../../upgrade/ssh-cert-migration.js";

describe("ssh-cert migration SQL", () => {
  it("compiles every statement for MySQL and Postgres", async () => {
    await runSshCertMigration();
    expect(sent.length).toBeGreaterThan(5);

    const mysql = new MySqlDialect();
    const pg = new PgDialect();
    for (const statement of sent as SQL[]) {
      const my = mysql.sqlToQuery(statement);
      const postgres = pg.sqlToQuery(statement);
      // Identifiers are backticked on MySQL, never double quoted.
      expect(my.sql).not.toContain('"');
      expect(postgres.sql).not.toContain("`");
      // Values travel as parameters, not inline text.
      expect(my.sql).not.toMatch(/'(vault|stepca|ssh-cert|step-ca)'/);
      expect(my.sql).not.toMatch(/RETURNING|ON CONFLICT|ILIKE|::/i);
      expect(my.params.length).toBe(postgres.params.length);
    }

    const insert = (sent as SQL[])
      .map((statement) => mysql.sqlToQuery(statement).sql)
      .find((text) => text.startsWith("INSERT"));
    expect(insert).toContain("INSERT INTO `p_vault_profiles`");
    const updates = (sent as SQL[])
      .map((statement) => mysql.sqlToQuery(statement).sql)
      .filter((text) => text.startsWith("UPDATE"));
    expect(updates).toEqual([
      "UPDATE `host_protocol_auth` SET auth_type = ? WHERE auth_type IN (?, ?)",
      "UPDATE `ssh_credentials` SET auth_type = ? WHERE auth_type IN (?, ?)",
      "UPDATE `ssh_data` SET auth_type = ? WHERE auth_type IN (?, ?)",
    ]);
  });
});
