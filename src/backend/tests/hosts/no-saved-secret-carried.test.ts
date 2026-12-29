import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  WEB_01,
  type World,
} from "../trash/trash-world.js";

/** A login with a user name and nothing else stays that way wherever it goes. */

let world: World;
let credentialId: number;

async function repository() {
  const { createCurrentCredentialRepository } =
    await import("../../database/repositories/factory.js");
  return createCurrentCredentialRepository();
}

async function savedFor(userId: string) {
  const all = await (await repository()).listDecryptedByUserId(userId);
  return all.filter((row) => row.name === "name only");
}

const nameOnly = {
  name: "name only",
  authType: "password",
  username: "deploy",
  password: null,
  key: null,
  privateKey: null,
  keyPassword: null,
};

const storedRows = () => ({
  credential: world.rows(
    "SELECT auth_type, username, password, key FROM ssh_credentials WHERE id = ?",
    credentialId,
  ),
  host: world.rows(
    "SELECT auth_type, credential_id, password FROM ssh_data WHERE id = ?",
    WEB_01,
  ),
});

beforeAll(async () => {
  world = await openWorld();
  const created = await (
    await repository()
  ).createEncryptedForUser(TEST_USER, {
    ...nameOnly,
    userId: TEST_USER,
    publicKey: null,
    keyType: null,
    detectedKeyType: null,
    usageCount: 0,
    lastUsed: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  credentialId = Number(created.id);
  world.sqlite
    .prepare(
      "UPDATE ssh_data SET auth_type = 'credential', credential_id = ?, password = NULL, override_credential_username = 0, share_ssh_auth = 1 WHERE id = ?",
    )
    .run(credentialId, WEB_01);
}, 60_000);

afterAll(() => world?.close());

beforeEach(() => {
  world.sqlite.exec("SAVEPOINT test");
  return () => world.sqlite.exec("ROLLBACK TO test; RELEASE test");
});

describe("a saved login with no password", () => {
  it("comes back from the trash as it was", async () => {
    const { deleteOwnedCredential } =
      await import("../../hosts/delete-credential.js");
    const trash = await import("../../trash/trash.js");
    const before = storedRows();

    const deleted = await deleteOwnedCredential(TEST_USER, credentialId);
    await trash.restoreFromTrash(TEST_USER, deleted!.trashId!, ["credential"]);

    expect(storedRows()).toEqual(before);
  });

  it("is shared with no password, so the other person is asked", async () => {
    const { SharedHostSecretsManager } =
      await import("../../rbac/shared-host-secrets-manager.js");
    await SharedHostSecretsManager.getInstance().resyncHost(WEB_01);
    const { resolveHostById } = await import("../../hosts/host-resolver.js");

    const shared = await resolveHostById(WEB_01, ALICE);

    expect(shared).toMatchObject({ username: "deploy", authType: "password" });
    expect(shared?.password).toBeFalsy();
  });

  it("goes through export and import unchanged", async () => {
    const { writeExportDatabase } =
      await import("../../database/export-database.js");
    const { importDatabase } =
      await import("../../database/import-database.js");
    const { default: Database } = await import("better-sqlite3");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-export-"));
    const file = path.join(dir, "export.sqlite");
    try {
      await writeExportDatabase(file, {
        id: TEST_USER,
        username: "test",
        isAdmin: false,
      });
      const exported = new Database(file, { readonly: true });
      const summary = await importDatabase(exported, {
        id: ALICE,
        isAdmin: false,
      });
      exported.close();

      expect(summary.errors).toEqual([]);
      const [imported] = await savedFor(ALICE);
      expect(imported).toMatchObject({
        authType: "password",
        username: "deploy",
      });
      expect(imported.password).toBeFalsy();
      expect(imported.key).toBeFalsy();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("syncs to another side and back unchanged", async () => {
    const { getEntity } = await import("../../plugins/sync-registry.js");
    const { createResolvers, loadWireRows, writeWireRow } =
      await import("../../sync/store.js");
    const entity = getEntity("sshCredentials")!;
    const sent = await loadWireRows(
      entity,
      TEST_USER,
      createResolvers(TEST_USER),
    );
    const row = [...sent.rows.values()].find(
      (item) => item.wire.name === "name only",
    )!;
    expect(row.wire).toMatchObject({
      authType: "password",
      username: "deploy",
    });
    expect(row.wire.password ?? null).toBeNull();

    // Sync ids are unique here, so the source row gives its own up first.
    world.sqlite
      .prepare("UPDATE ssh_credentials SET sync_id = 'left' WHERE id = ?")
      .run(credentialId);
    await writeWireRow(entity, ALICE, row.wire, createResolvers(ALICE));

    const [copy] = await savedFor(ALICE);
    expect(copy.password).toBeFalsy();
    const back = await loadWireRows(entity, ALICE, createResolvers(ALICE));
    expect(back.rows.get(row.syncId)?.hash).toBe(row.hash);
  });
});
