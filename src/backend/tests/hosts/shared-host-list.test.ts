import type Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../trash/trash-world.js";

/**
 * The lists read what a recipient has stored once for all rows. Each row must
 * say the same as asking for that one alone, on a real 26.12 database.
 */

type Row = Record<string, unknown>;
const HOSTS = 24;

let world: World;
let reads: typeof import("../../hosts/host-reads.js");
let shared: typeof import("../../credentials/shared-credentials.js");
let hostIds: number[];

/** How many statements a call runs. */
async function queriesOf(run: () => Promise<unknown>): Promise<number> {
  const sqlite = world.sqlite as Database.Database & {
    prepare: (sql: string) => Database.Statement;
  };
  const prepare = sqlite.prepare;
  let count = 0;
  sqlite.prepare = function (this: Database.Database, sql: string) {
    count++;
    return prepare.call(this, sql);
  } as typeof prepare;
  try {
    await run();
  } finally {
    sqlite.prepare = prepare;
  }
  return count;
}

beforeAll(async () => {
  world = await openWorld();
  reads = await import("../../hosts/host-reads.js");
  shared = await import("../../credentials/shared-credentials.js");
  const { createCurrentCredentialRepository } =
    await import("../../database/repositories/factory.js");
  const { SharedHostSecretsManager } =
    await import("../../rbac/shared-host-secrets-manager.js");
  const { DataCrypto } = await import("../../crypto/data-crypto.js");
  expect(DataCrypto.getUserDataKey(ALICE)).toBeTruthy();

  const login = (userId: string, name: string) =>
    createCurrentCredentialRepository().createEncryptedForUser(userId, {
      userId,
      name,
      authType: "password",
      username: name,
      password: `${name}-pw`,
      certPublicKey: `${name}-cert`,
    });
  const [mine, onFolder] = [
    await login(ALICE, "alice-host"),
    await login(ALICE, "alice-folder"),
  ];
  const owners: number[] = [];
  for (let i = 0; i < HOSTS; i++) {
    owners.push((await login(TEST_USER, `owner-${i}`)).id);
  }
  world.sqlite.exec("DELETE FROM host_access; DELETE FROM credential_access;");
  hostIds = owners.map((credentialId, i) => {
    const { lastInsertRowid } = world.sqlite
      .prepare(
        `INSERT INTO ssh_data (user_id, name, ip, port, username, auth_type, credential_id, folder, share_ssh_auth, sync_id)
         VALUES (?, ?, '10.0.0.1', 22, 'root', ?, ?, ?, ?, ?)`,
      )
      .run(
        TEST_USER,
        `shared-${i}`,
        i % 6 === 5 ? "none" : "credential",
        i % 6 === 5 ? null : credentialId,
        i % 6 === 4 ? "Prod / Web" : null,
        i % 2,
        `shared-host-${i}`,
      );
    return Number(lastInsertRowid);
  });
  const grant = world.sqlite.prepare(
    "INSERT INTO host_access (host_id, user_id, granted_by, permission_level) VALUES (?, ?, ?, ?)",
  );
  for (const [i, id] of hostIds.entries()) {
    const { lastInsertRowid } = grant.run(
      id,
      ALICE,
      TEST_USER,
      i % 3 ? "connect" : "edit",
    );
    // One of the shared logins has no copy yet, so reading it makes one.
    if (i !== 1) {
      await SharedHostSecretsManager.getInstance().snapshotForUser(
        Number(lastInsertRowid),
        id,
        ALICE,
        TEST_USER,
      );
    }
    if (i % 6 === 2) {
      world.sqlite
        .prepare(
          "INSERT INTO shared_host_auth_overrides (host_id, user_id, protocol, credential_id) VALUES (?, ?, 'ssh', ?)",
        )
        .run(id, ALICE, mine.id);
    }
  }
  world.sqlite
    .prepare(
      "INSERT INTO shared_folder_auth_overrides (user_id, folder, protocol, credential_id) VALUES (?, 'Prod', 'ssh', ?)",
    )
    .run(ALICE, onFolder.id);
  const share = world.sqlite.prepare(
    "INSERT INTO credential_access (credential_id, user_id, granted_by, permission_level) VALUES (?, ?, ?, ?)",
  );
  for (const [i, id] of owners.entries()) {
    share.run(id, ALICE, TEST_USER, i % 2 ? "manage" : "use");
  }
}, 60_000);

afterAll(() => world?.close());

const byId = (rows: Row[]) =>
  rows.toSorted((a, b) => Number(a.id) - Number(b.id));

describe("a list of things shared with someone", () => {
  it("shows each host as it shows alone", async () => {
    const list = (await reads.listHostsForUser(ALICE)) as Row[];
    const listed = byId(list.filter((host) => hostIds.includes(+host.id!)));
    expect(listed).toHaveLength(HOSTS);
    for (const host of listed) {
      const alone = (await reads.readHostForUser(
        ALICE,
        String(host.id),
      )) as Row;
      expect({
        authOverrides: host.authOverrides,
        authType: host.authType,
        username: host.username,
      }).toEqual({
        authOverrides: alone.authOverrides,
        authType: alone.authType,
        username: alone.username,
      });
    }
    // Every kind of login took part.
    const kinds = listed.map((host) =>
      JSON.stringify((host.authOverrides as { ssh: Row }).ssh),
    );
    expect(new Set(kinds).size).toBeGreaterThanOrEqual(4);
  });

  it("resolves each host for sync as it resolves alone", async () => {
    const { hostResolverFor, resolveHostById } =
      await import("../../hosts/host-resolver.js");
    const options = { allowMissingLogin: true, withoutPluginSettings: true };
    const stranger = Number(
      world.sqlite
        .prepare(
          "INSERT INTO ssh_data (user_id, name, ip, port, username, auth_type) VALUES (?, 'not shared', '10.0.0.2', 22, 'root', 'none')",
        )
        .run(TEST_USER).lastInsertRowid,
    );
    const resolve = await hostResolverFor(
      ALICE,
      [...hostIds, stranger],
      options,
    );
    expect(await resolve(stranger)).toBeNull();
    const logins = new Set<unknown>();
    for (const id of hostIds) {
      const host = await resolve(id);
      expect(host).toEqual(await resolveHostById(id, ALICE, options));
      logins.add(host?.username);
    }
    expect(logins.size).toBeGreaterThan(3);
    // The owner lent this one, and its certificate comes along.
    expect(await resolve(hostIds[3])).toMatchObject({
      loginLent: true,
      certPublicKey: "owner-3-cert",
    });

    const used = () =>
      world.sqlite
        .prepare("SELECT max(last_accessed_at) AS at FROM host_access")
        .get();
    world.sqlite.exec("UPDATE host_access SET last_accessed_at = NULL");
    expect(
      await queriesOf(async () => {
        const one = await hostResolverFor(ALICE, hostIds, options);
        for (const id of hostIds) await one(id);
      }),
    ).toBeLessThan(HOSTS);
    // Syncing a host is not using it.
    expect(used()).toEqual({ at: null });
  });

  it("shows each credential as it shows alone", async () => {
    const list = byId(await shared.listSharedCredentialsForUser(ALICE));
    expect(list).toHaveLength(HOSTS);
    expect(list[1]).toMatchObject({
      username: "owner-1",
      permissionLevel: "manage",
      isShared: true,
    });
    expect(list[1].editVersion).toBeTruthy();
    for (const credential of list) {
      expect(
        await shared.findSharedCredentialForUser(+credential.id!, ALICE),
      ).toEqual(credential);
    }
  });

  it("does not ask the database per row", async () => {
    // Copies are made on the first read.
    await reads.listHostsForUser(ALICE);
    await shared.listSharedCredentialsForUser(ALICE);

    expect(await queriesOf(() => reads.listHostsForUser(ALICE))).toBeLessThan(
      HOSTS,
    );
    expect(
      await queriesOf(() => shared.listSharedCredentialsForUser(ALICE)),
    ).toBeLessThan(HOSTS / 2);
  });
});
