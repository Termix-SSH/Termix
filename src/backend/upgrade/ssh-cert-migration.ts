/**
 * Moves the Vault and Step CA plugins' hosts to the built-in "ssh-cert"
 * auth type.
 *
 * Step CA kept one CA in its admin settings; that becomes one shared step-ca
 * profile owned by the first admin, made once (the vault kv remembers it, so
 * a profile an admin deletes stays deleted). Its private endpoints join the
 * vault private hosts list. Hosts, credentials and protocol logins with
 * "vault" or "stepca" become "ssh-cert"; a Step CA host points at the new
 * profile, a Vault host keeps its own. "vault" and "stepca" stay as aliases,
 * so whatever an old client writes later still connects and is moved on the
 * next boot. Idempotent.
 */

import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { databaseLogger } from "../logging/logger.js";
import {
  createCurrentPluginSettingsRepository,
  createCurrentPluginStorageRepository,
} from "../database/repositories/factory.js";
import { runStatement, selectRows } from "../crypto/migration/raw-rows.js";

const AUTH_TYPE = "ssh-cert";
const VAULT_ID = "vault";
const STEP_CA_ID = "step-ca";
const PROFILE_KEY = "stepCaProfileId";
const PROFILES = "p_vault_profiles";

/** The Step CA plugin's admin value, or undefined. */
async function stepCaSetting(key: string): Promise<unknown> {
  const row = await createCurrentPluginSettingsRepository().get(
    STEP_CA_ID,
    "admin",
    null,
    key,
  );
  if (!row?.value) return undefined;
  try {
    return JSON.parse(row.value);
  } catch {
    return undefined;
  }
}

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

/** The profile the Step CA settings became, made on the first run. */
async function stepCaProfileId(): Promise<number | null> {
  const kv = createCurrentPluginStorageRepository();
  const kept = await kv.get(VAULT_ID, PROFILE_KEY);
  if (kept !== null) {
    const id = Number(JSON.parse(kept));
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  const caUrl = text(await stepCaSetting("caUrl"));
  const fingerprint = text(await stepCaSetting("fingerprint"));
  const provisioner = text(await stepCaSetting("provisioner"));
  if (!caUrl || !fingerprint || !provisioner) return null;

  const [admin] = await selectRows<{ id: string }>(
    sql`SELECT id FROM users WHERE is_admin = TRUE ORDER BY registered_at, id LIMIT 1`,
  );
  if (!admin) return null;

  const requireUser =
    (await stepCaSetting("requireUsernamePrincipal")) !== false;
  const made = () =>
    selectRows<{ id: number }>(
      sql`SELECT id FROM ${sql.identifier(PROFILES)} WHERE provider = ${"step-ca"} AND user_id = ${admin.id} AND vault_addr = ${caUrl} AND fingerprint = ${fingerprint} AND provisioner = ${provisioner} ORDER BY id`,
    );
  const now = new Date().toISOString();
  // It is there already when an earlier start was cut off right after this.
  if ((await made()).length === 0)
    await runStatement(
      sql`INSERT INTO ${sql.identifier(PROFILES)} (user_id, name, provider, vault_addr, ssh_role, fingerprint, provisioner, require_username_principal, shared, sync_id, created_at, updated_at) VALUES (${admin.id}, ${"Step CA"}, ${"step-ca"}, ${caUrl}, ${""}, ${fingerprint}, ${provisioner}, ${sql.raw(requireUser ? "TRUE" : "FALSE")}, TRUE, ${randomUUID()}, ${now}, ${now})`,
    );
  const [created] = await made();
  if (!created) return null;
  const id = Number(created.id);
  await addPrivateEndpoints(await stepCaSetting("privateEndpoints"));
  // Last, since it stops all of this from running again.
  await kv.set(VAULT_ID, PROFILE_KEY, JSON.stringify(id));
  return id;
}

/** Step CA's private endpoints, added to the vault private hosts list. */
async function addPrivateEndpoints(raw: unknown): Promise<void> {
  const extra = text(raw)
    .split(/[\s,]+/)
    .map((entry) => entry.toLowerCase())
    .filter(Boolean);
  if (extra.length === 0) return;
  const repository = createCurrentPluginSettingsRepository();
  const row = await repository.get(VAULT_ID, "admin", null, "privateHosts");
  let current = "";
  try {
    current = text(row?.value ? JSON.parse(row.value) : "");
  } catch {
    current = "";
  }
  const have = current.split(/[\s,]+/).map((entry) => entry.toLowerCase());
  const added = extra.filter((entry) => !have.includes(entry));
  if (added.length === 0) return;
  const next = [current, ...added].filter(Boolean).join("\n");
  await repository.set(
    VAULT_ID,
    "admin",
    null,
    "privateHosts",
    JSON.stringify(next),
  );
}

/** Hosts that sign in through Step CA, directly or through a credential. */
async function stepCaHostIds(): Promise<number[]> {
  const rows = await selectRows<{ id: number }>(
    sql`SELECT id FROM ssh_data WHERE auth_type = ${"stepca"} OR credential_id IN (SELECT id FROM ssh_credentials WHERE auth_type = ${"stepca"})`,
  );
  return rows.map((row) => Number(row.id));
}

export async function runSshCertMigration(): Promise<{
  hosts: number;
  profileId: number | null;
}> {
  const [left] = await selectRows<{ count: number | string }>(
    sql`SELECT COUNT(*) AS count FROM ssh_data WHERE auth_type IN (${"vault"}, ${"stepca"})`,
  );
  const [credentials] = await selectRows<{ count: number | string }>(
    sql`SELECT COUNT(*) AS count FROM ssh_credentials WHERE auth_type IN (${"vault"}, ${"stepca"})`,
  );
  const pending = Number(left?.count ?? 0) + Number(credentials?.count ?? 0);

  let profileId: number | null = null;
  try {
    profileId = await stepCaProfileId();
  } catch {
    // The vault feature has not made its table yet; try again next boot.
    return { hosts: 0, profileId: null };
  }
  if (pending === 0) return { hosts: 0, profileId };

  const stepCaHosts = await stepCaHostIds();
  if (profileId !== null && stepCaHosts.length > 0) {
    const { getBuiltInFeature } = await import("../features/list.js");
    const { setSetting } = await import("../plugins/settings.js");
    const manifest = getBuiltInFeature(VAULT_ID)!.manifest;
    for (const hostId of stepCaHosts) {
      await setSetting(manifest, "host", hostId, "profileId", profileId, {
        trusted: true,
      });
    }
    const { changeHostOverrides } =
      await import("../hosts/defaults/overrides.js");
    await changeHostOverrides(stepCaHosts, { own: [[VAULT_ID, "profileId"]] });
  }

  // The hosts go last: a start that is cut off before them does this again.
  for (const table of ["host_protocol_auth", "ssh_credentials", "ssh_data"]) {
    await runStatement(
      sql`UPDATE ${sql.identifier(table)} SET auth_type = ${AUTH_TYPE} WHERE auth_type IN (${"vault"}, ${"stepca"})`,
    );
  }

  databaseLogger.info("Moved Vault and Step CA hosts to SSH certificates", {
    operation: "ssh_cert_migration",
    pending,
    stepCaHosts: stepCaHosts.length,
  });
  return { hosts: pending, profileId };
}
