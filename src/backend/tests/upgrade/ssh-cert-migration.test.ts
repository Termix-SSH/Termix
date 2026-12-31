/**
 * A 26.12 database with Vault and Step CA hosts moves to "ssh-cert": the
 * Step CA admin settings become one shared step-ca profile, its hosts point
 * at it, Vault hosts keep their profile, and a second run changes nothing.
 * Runs on SQLite, or on TEST_DIALECT's server.
 */

import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TestSqliteDatabase,
  testDialect,
} from "../database/repositories/test-support.js";

const state = vi.hoisted(() => ({
  db: null as null | { drizzle: unknown },
}));

vi.mock("../../database/db/connection.js", () => ({
  getDb: () => state.db!.drizzle,
  getSqlite: () => null,
}));

import { migrations } from "../../features/vault/migrations.js";
import { runSshCertMigration } from "../../upgrade/ssh-cert-migration.js";

const dialect = testDialect();
let database: TestSqliteDatabase | null = null;

const FINGERPRINT = "ab".repeat(32);

/** The vault feature's own tables, as its migrations make them. */
async function createVaultTables(): Promise<void> {
  // On Postgres the core schema's old foreign key follows the renamed table.
  const cascade = dialect === "postgres" ? " CASCADE" : "";
  if (dialect === "mysql") {
    await database!
      .run(
        sql.raw(
          "ALTER TABLE ssh_data DROP FOREIGN KEY ssh_data_vault_profile_id_vault_profiles_id_fk",
        ),
      )
      .catch(() => undefined);
  }
  await database!.run(sql.raw(`DROP TABLE IF EXISTS p_vault_tokens${cascade}`));
  await database!.run(
    sql.raw(`DROP TABLE IF EXISTS p_vault_profiles${cascade}`),
  );
  for (const migration of migrations[dialect]) {
    for (const statement of migration.sql
      .split(/;\s*\n/)
      .map((part) => part.replace(/^\s*--.*$/gm, "").trim())
      .filter(Boolean)) {
      await database!.run(sql.raw(statement));
    }
  }
}

// MySQL reads backslashes in strings and keeps "key" for itself.
const json = (value: unknown) => {
  const text = JSON.stringify(value);
  return `'${dialect === "mysql" ? text.replace(/\\/g, "\\\\") : text}'`;
};
const KEY = dialect === "mysql" ? "`key`" : "key";

async function seedStepCa(extra: Record<string, unknown> = {}) {
  const values = {
    caUrl: "https://ca.lan:9000",
    fingerprint: FINGERPRINT,
    provisioner: "authentik",
    privateEndpoints: "ca.lan, idp.lan",
    requireUsernamePrincipal: false,
    ...extra,
  };
  for (const [key, value] of Object.entries(values)) {
    await database!.exec(
      `INSERT INTO plugin_settings (plugin_id, scope, scope_id, ${KEY}, value) VALUES ('step-ca', 'admin', NULL, '${key}', ${json(value)});`,
    );
  }
}

beforeEach(async () => {
  vi.stubEnv("DATABASE_DIALECT", dialect);
  database = new TestSqliteDatabase();
  state.db = await database.connect();
  await createVaultTables();
  await database.exec(`
    INSERT INTO users (id, username, password_hash, is_admin, registered_at) VALUES
      ('later-admin', 'later', 'x', TRUE, '2026-02-01 00:00:00'),
      ('first-admin', 'first', 'x', TRUE, '2026-01-01 00:00:00'),
      ('user', 'user', 'x', FALSE, '2025-12-01 00:00:00');
    INSERT INTO plugins (id, name, version, manifest_json) VALUES
      ('vault', 'SSH Certificates', '1.2.0', '{}'), ('step-ca', 'Step CA', '1.2.0', '{}');
    INSERT INTO plugin_settings (plugin_id, scope, scope_id, ${KEY}, value) VALUES
      ('vault', 'admin', NULL, 'privateHosts', ${json("vault.lan\nca.lan")});
    INSERT INTO ssh_credentials (id, user_id, name, username, auth_type) VALUES
      (5, 'user', 'step cred', 'root', 'stepca'),
      (6, 'user', 'vault cred', 'root', 'vault'),
      (7, 'user', 'pw cred', 'root', 'password');
    INSERT INTO ssh_data (id, user_id, connection_type, name, ip, port, username, auth_type) VALUES
      (1, 'user', 'ssh', 'step', '10.0.0.1', 22, 'root', 'stepca'),
      (2, 'user', 'ssh', 'vault', '10.0.0.2', 22, 'root', 'vault'),
      (4, 'user', 'ssh', 'plain', '10.0.0.4', 22, 'root', 'password');
    INSERT INTO ssh_data (id, user_id, connection_type, name, ip, port, username, auth_type, credential_id) VALUES
      (3, 'user', 'ssh', 'via cred', '10.0.0.3', 22, 'root', 'credential', 5);
    INSERT INTO plugin_settings (plugin_id, scope, scope_id, ${KEY}, value) VALUES
      ('vault', 'host', '2', 'profileId', '9');
    UPDATE ssh_data SET default_overrides = '{"core":[],"vault":[]}' WHERE id = 1;
    INSERT INTO host_protocol_auth (host_id, user_id, protocol, auth_type) VALUES
      (2, 'user', 'telnet', 'vault');
  `);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await database?.close();
  database = null;
});

async function authTypes(table: string) {
  const rows = await database!.query<{ id: number; auth_type: string }>(
    sql`SELECT id, auth_type FROM ${sql.identifier(table)} ORDER BY id`,
  );
  return Object.fromEntries(rows.map((row) => [Number(row.id), row.auth_type]));
}

async function setting(
  pluginId: string,
  scope: string,
  key: string,
  scopeId: string | null,
) {
  const rows = await database!.query<{ value: string }>(
    scopeId === null
      ? sql`SELECT value FROM plugin_settings WHERE plugin_id = ${pluginId} AND scope = ${scope} AND scope_id IS NULL AND ${sql.raw(KEY)} = ${key}`
      : sql`SELECT value FROM plugin_settings WHERE plugin_id = ${pluginId} AND scope = ${scope} AND scope_id = ${scopeId} AND ${sql.raw(KEY)} = ${key}`,
  );
  return rows[0] ? JSON.parse(rows[0].value) : undefined;
}

async function profiles() {
  return database!.query<Record<string, unknown>>(
    sql`SELECT * FROM p_vault_profiles ORDER BY id`,
  );
}

const truthy = (value: unknown) => value === true || Number(value) === 1;

describe("runSshCertMigration", () => {
  it("turns the Step CA settings into one shared profile owned by the first admin", async () => {
    await seedStepCa();
    const result = await runSshCertMigration();

    const [profile] = await profiles();
    expect(result).toEqual({ hosts: 4, profileId: Number(profile.id) });
    expect(profile).toMatchObject({
      user_id: "first-admin",
      name: "Step CA",
      provider: "step-ca",
      vault_addr: "https://ca.lan:9000",
      ssh_role: "",
      fingerprint: FINGERPRINT,
      provisioner: "authentik",
    });
    expect(truthy(profile.shared)).toBe(true);
    expect(truthy(profile.require_username_principal)).toBe(false);
    expect(profile.sync_id).toEqual(expect.any(String));

    const kept = await database!.query<{ value: string }>(
      sql`SELECT value FROM plugin_storage WHERE plugin_id = 'vault' AND ${sql.raw(KEY)} = 'stepCaProfileId'`,
    );
    expect(JSON.parse(kept[0].value)).toBe(Number(profile.id));
    // Private endpoints join the list once.
    expect(await setting("vault", "admin", "privateHosts", null)).toBe(
      "vault.lan\nca.lan\nidp.lan",
    );
  });

  it("moves every vault and stepca row to ssh-cert and points Step CA hosts at the profile", async () => {
    await seedStepCa();
    const { profileId } = await runSshCertMigration();

    expect(await authTypes("ssh_data")).toEqual({
      1: "ssh-cert",
      2: "ssh-cert",
      3: "credential",
      4: "password",
    });
    expect(await authTypes("ssh_credentials")).toEqual({
      5: "ssh-cert",
      6: "ssh-cert",
      7: "password",
    });
    expect(Object.values(await authTypes("host_protocol_auth"))).toEqual([
      "ssh-cert",
    ]);
    expect(await setting("vault", "host", "profileId", "1")).toBe(profileId);
    expect(await setting("vault", "host", "profileId", "3")).toBe(profileId);
    // A Vault host keeps the profile it had.
    expect(await setting("vault", "host", "profileId", "2")).toBe(9);
    expect(await setting("vault", "host", "profileId", "4")).toBeUndefined();

    // The value is the host's own, not an inherited default. A host never
    // classified is left for its first pass, which keeps the value.
    const [host] = await database!.query<{ default_overrides: string | null }>(
      sql`SELECT default_overrides FROM ssh_data WHERE id = 1`,
    );
    expect(JSON.parse(host.default_overrides ?? "{}")).toMatchObject({
      vault: expect.arrayContaining(["profileId"]),
    });
  });

  it("changes nothing on a second run", async () => {
    await seedStepCa();
    const first = await runSshCertMigration();
    const before = {
      profiles: await profiles(),
      hosts: await authTypes("ssh_data"),
      hosts1: await setting("vault", "host", "profileId", "1"),
      privateHosts: await setting("vault", "admin", "privateHosts", null),
    };
    const second = await runSshCertMigration();
    expect(second).toEqual({ hosts: 0, profileId: first.profileId });
    expect({
      profiles: await profiles(),
      hosts: await authTypes("ssh_data"),
      hosts1: await setting("vault", "host", "profileId", "1"),
      privateHosts: await setting("vault", "admin", "privateHosts", null),
    }).toEqual(before);
  });

  it("makes no second profile after a start that was cut off", async () => {
    await seedStepCa();
    const { profileId } = await runSshCertMigration();
    await database!.exec(`
      DELETE FROM plugin_storage WHERE plugin_id = 'vault';
      UPDATE ssh_data SET auth_type = 'stepca' WHERE id = 1;
    `);
    expect(await runSshCertMigration()).toEqual({ hosts: 1, profileId });
    expect(await profiles()).toHaveLength(1);
  });

  it("moves a stepca host an old client writes later and gives it the profile", async () => {
    await seedStepCa();
    const { profileId } = await runSshCertMigration();
    await database!.exec(`
      INSERT INTO ssh_data (id, user_id, connection_type, name, ip, port, username, auth_type) VALUES
        (8, 'user', 'ssh', 'late', '10.0.0.8', 22, 'root', 'stepca');
    `);
    expect(await runSshCertMigration()).toEqual({ hosts: 1, profileId });
    expect((await authTypes("ssh_data"))[8]).toBe("ssh-cert");
    expect(await setting("vault", "host", "profileId", "8")).toBe(profileId);
    expect(await profiles()).toHaveLength(1);
  });

  it("does not bring back a profile an admin deleted", async () => {
    await seedStepCa();
    await runSshCertMigration();
    await database!.run(sql`DELETE FROM p_vault_profiles`);
    await runSshCertMigration();
    expect(await profiles()).toHaveLength(0);
  });

  it("moves Vault hosts without Step CA settings and makes no profile", async () => {
    const result = await runSshCertMigration();
    expect(result).toEqual({ hosts: 4, profileId: null });
    expect(await profiles()).toHaveLength(0);
    expect((await authTypes("ssh_data"))[1]).toBe("ssh-cert");
    expect(await setting("vault", "host", "profileId", "1")).toBeUndefined();
    expect(await setting("vault", "host", "profileId", "2")).toBe(9);
  });

  it("makes no profile from half filled Step CA settings", async () => {
    await seedStepCa({ provisioner: "" });
    expect((await runSshCertMigration()).profileId).toBeNull();
    expect(await profiles()).toHaveLength(0);
  });

  it("waits for the next boot while the vault tables are missing", async () => {
    await seedStepCa();
    await database!.run(sql.raw("DROP TABLE p_vault_tokens"));
    await database!.run(sql.raw("DROP TABLE p_vault_profiles"));
    expect(await runSshCertMigration()).toEqual({ hosts: 0, profileId: null });
    expect((await authTypes("ssh_data"))[1]).toBe("stepca");
    await createVaultTables();
    expect((await runSshCertMigration()).hosts).toBe(4);
    expect((await authTypes("ssh_data"))[1]).toBe("ssh-cert");
  });
});
