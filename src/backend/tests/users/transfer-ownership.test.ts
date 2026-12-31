import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addUsers, openRealDatabase } from "../fixtures/real-database.js";
import { DataCrypto } from "../../crypto/data-crypto.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostProtocolAuthRepository,
} from "../../database/repositories/factory.js";

const resync = vi.hoisted(() => ({ host: vi.fn(), credential: vi.fn() }));
vi.mock("../../rbac/shared-host-secrets-manager.js", () => ({
  SharedHostSecretsManager: {
    getInstance: () => ({ resyncHost: resync.host }),
  },
}));
vi.mock("../../rbac/shared-credential-secrets-manager.js", () => ({
  SharedCredentialSecretsManager: {
    getInstance: () => ({ resyncCredential: resync.credential }),
  },
}));

const { transferOwnership } = await import("../../users/transfer-ownership.js");

const KEYS: Record<string, Buffer> = {
  leaver: Buffer.alloc(32, 1),
  heir: Buffer.alloc(32, 2),
  other: Buffer.alloc(32, 3),
};

let sqlite: Database.Database;
let close: () => Promise<void>;

const all = (query: string) => sqlite.prepare(query).all();
const addHost = (id: number, owner: string, folder: string) =>
  sqlite
    .prepare(
      `INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type, folder, password)
       VALUES (?, ?, 'web', '10.0.0.1', 22, 'root', 'password', ?, ?)`,
    )
    .run(
      id,
      owner,
      folder,
      DataCrypto.encryptRecord(
        "ssh_data",
        { id, password: "host-secret" },
        owner,
        KEYS[owner],
      ).password,
    );

beforeEach(async () => {
  resync.host.mockReset();
  resync.credential.mockReset();
  vi.spyOn(DataCrypto, "validateUserAccess").mockImplementation(
    (id) => KEYS[id],
  );
  ({ sqlite, close } = await openRealDatabase());
  addUsers(sqlite, "leaver", "heir", "other", "alice");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await close();
});

describe("transferOwnership", () => {
  it("refuses a transfer to the same account", async () => {
    await expect(transferOwnership("leaver", "leaver")).rejects.toThrow();
  });

  it("seals hosts, logins and credentials for the new owner", async () => {
    addHost(1, "leaver", "Prod");
    await createCurrentHostProtocolAuthRepository().upsert(
      "leaver",
      1,
      {
        protocol: "rdp",
        authType: "direct",
        credentialId: null,
        username: "admin",
        password: "rdp-secret",
        fields: { domain: "corp" },
        secretFields: { gatewayPassword: "gw-secret" },
      },
      KEYS.leaver,
    );
    const { password } = DataCrypto.encryptRecord(
      "ssh_credentials",
      { id: 5, password: "key-secret" },
      "leaver",
      KEYS.leaver,
    );
    sqlite
      .prepare(
        "INSERT INTO ssh_credentials (id, user_id, name, auth_type, password) VALUES (5, 'leaver', 'key', 'password', ?)",
      )
      .run(password);

    expect(await transferOwnership("leaver", "heir")).toEqual({
      hosts: 1,
      credentials: 1,
    });

    const [host] = all("SELECT * FROM ssh_data") as Record<string, unknown>[];
    expect(host.user_id).toBe("heir");
    expect(
      DataCrypto.decryptRecord("ssh_data", host, "heir", KEYS.heir).password,
    ).toBe("host-secret");
    expect(
      await createCurrentHostProtocolAuthRepository().find(1, "rdp", KEYS.heir),
    ).toMatchObject({
      username: "admin",
      password: "rdp-secret",
      secretFields: { gatewayPassword: "gw-secret" },
    });
    const credential = await createCurrentCredentialRepository().findById(5);
    expect(credential?.userId).toBe("heir");
    expect(
      DataCrypto.decryptRecord(
        "ssh_credentials",
        credential as Record<string, unknown>,
        "heir",
        KEYS.heir,
      ).password,
    ).toBe("key-secret");
    expect(resync.host).toHaveBeenCalledWith(1);
    expect(resync.credential).toHaveBeenCalledWith(5, "heir");
  });

  it("keeps the shares, except those to the new owner", async () => {
    addHost(1, "leaver", "Prod");
    sqlite.exec(`
      INSERT INTO host_access (host_id, user_id, granted_by, permission_level)
      VALUES (1, 'alice', 'leaver', 'view'), (1, 'heir', 'leaver', 'manage');
    `);
    await transferOwnership("leaver", "heir");
    expect(all("SELECT user_id, granted_by FROM host_access")).toEqual([
      { user_id: "alice", granted_by: "heir" },
    ]);
  });

  it("ends what the leaver shared on hosts the new owner can't share", async () => {
    addHost(1, "other", "Prod");
    sqlite.exec(`
      INSERT INTO host_access (host_id, user_id, granted_by, permission_level)
      VALUES (1, 'leaver', 'other', 'manage'), (1, 'alice', 'leaver', 'view');
    `);
    await transferOwnership("leaver", "heir");
    expect(all("SELECT user_id FROM host_access")).toEqual([
      { user_id: "leaver" },
    ]);
  });

  it("moves folder shares, except to the new owner or into their folders", async () => {
    addHost(1, "heir", "Mine / Web");
    sqlite.exec(`
      INSERT INTO folder_access (owner_user_id, folder, user_id, granted_by, permission_level)
      VALUES ('leaver', 'Prod', 'alice', 'leaver', 'connect'),
             ('leaver', 'Prod', 'heir', 'leaver', 'view'),
             ('leaver', 'Mine', 'alice', 'leaver', 'view');
    `);
    await transferOwnership("leaver", "heir");
    expect(
      all(
        "SELECT owner_user_id, folder, user_id, granted_by FROM folder_access",
      ),
    ).toEqual([
      {
        owner_user_id: "heir",
        folder: "Prod",
        user_id: "alice",
        granted_by: "heir",
      },
    ]);
  });

  it("goes on when a recipient's copy can't be made", async () => {
    addHost(1, "leaver", "Prod");
    resync.host.mockRejectedValue(new Error("locked"));
    expect((await transferOwnership("leaver", "heir")).hosts).toBe(1);
  });
});
