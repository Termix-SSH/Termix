import ssh2 from "ssh2";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestSqliteDatabase } from "../database/repositories/test-support.js";
import { clearHostLocks, provideHostLocks } from "../../hosts/locks.js";

const db = vi.hoisted(() => ({ current: null as unknown }));
const audit = vi.hoisted(() => ({
  logAudit: vi.fn(async () => {}),
  getAuditUsername: vi.fn(async (id: string) => id),
}));

vi.mock("../../database/db/connection.js", () => ({
  getDb: () => db.current,
  getSqlite: () => null,
}));
vi.mock("../../audit/audit-logger.js", () => audit);

const {
  applyKnownHostsImport,
  exportKnownHosts,
  forgetHostKeys,
  listKnownHosts,
  previewKnownHostsImport,
  sha256Fingerprint,
} = await import("../../hosts/known-hosts.js");

function publicKey() {
  const [type, base64] = ssh2.utils
    .generateKeyPairSync("ed25519")
    .public.split(" ");
  return {
    line: `${type} ${base64}`,
    hex: Buffer.from(base64, "base64").toString("hex"),
  };
}

const first = publicKey();
const second = publicKey();

let adapter: TestSqliteDatabase;

async function column(hostId: number, name: string): Promise<unknown> {
  const rows = await listRows(hostId);
  return rows[name];
}

async function listRows(hostId: number): Promise<Record<string, unknown>> {
  const { createCurrentRepositoryContext } =
    await import("../../database/repositories/factory.js");
  const { hosts } = await import("../../database/db/schema.js");
  const { eq } = await import("drizzle-orm");
  const [row] = await createCurrentRepositoryContext()
    .drizzle.select()
    .from(hosts)
    .where(eq(hosts.id, hostId));
  return row as Record<string, unknown>;
}

beforeEach(async () => {
  adapter = new TestSqliteDatabase();
  const context = await adapter.connect();
  db.current = context.drizzle;
  const permissions = JSON.stringify(["hosts.view", "hosts.edit"]);
  await adapter.exec(`
    INSERT INTO users (id, username, password_hash)
    VALUES ('alice', 'alice', 'x'), ('bob', 'bob', 'x'),
      ('carol', 'carol', 'x'), ('dave', 'dave', 'x');
    INSERT INTO roles (id, name, display_name, permissions)
    VALUES (1, 'people', 'People', '${permissions}');
    INSERT INTO user_roles (user_id, role_id)
    VALUES ('alice', 1), ('bob', 1), ('carol', 1), ('dave', 1);
    INSERT INTO ssh_data (
      id, user_id, name, ip, port, username, auth_type, host_key_fingerprint,
      host_key_type, host_key_first_seen, host_key_changed_count,
      host_key_trusted_by
    )
    VALUES
      (1, 'alice', 'web', '10.0.0.1', 22, 'root', 'none', '${first.hex}',
        'ssh-ed25519', '2026-01-02T03:04:05.000Z', 0, 'alice'),
      (2, 'alice', 'jump', '10.0.0.2', 2222, 'root', 'none', NULL,
        NULL, NULL, 0, NULL),
      (3, 'alice', 'odd', '10.0.0.3', 22, 'root', 'none', 'SHA256:old',
        'ssh-rsa', NULL, 2, 'gone');
    INSERT INTO host_access (host_id, user_id, granted_by, permission_level)
    VALUES (1, 'bob', 'alice', 'connect'), (1, 'carol', 'alice', 'edit');
  `);
  audit.logAudit.mockClear();
});

afterEach(async () => {
  clearHostLocks();
  await adapter.close();
});

describe("listing saved keys", () => {
  it("shows the caller's hosts with who trusted each key", async () => {
    const rows = await listKnownHosts("alice");
    expect(rows.map((row) => row.name).sort()).toEqual(["odd", "web"]);
    expect(rows.find((row) => row.hostId === 1)).toMatchObject({
      address: "10.0.0.1",
      port: 22,
      fingerprint: sha256Fingerprint(first.hex),
      firstSeen: "2026-01-02T03:04:05.000Z",
      trustedBy: "alice",
      canForget: true,
      exportable: true,
    });
    expect(rows.find((row) => row.hostId === 3)).toMatchObject({
      firstSeen: null,
      changedCount: 2,
      trustedBy: null,
      exportable: false,
    });
  });

  it("shows shared hosts only to the people they are shared with", async () => {
    expect((await listKnownHosts("bob"))[0]).toMatchObject({
      hostId: 1,
      canForget: false,
    });
    expect((await listKnownHosts("carol"))[0]).toMatchObject({
      hostId: 1,
      canForget: true,
    });
    expect(await listKnownHosts("dave")).toEqual([]);
  });
});

describe("forgetting keys", () => {
  const forget = (userId: string, ids: number[]) =>
    forgetHostKeys({ userId, ipAddress: "1.2.3.4" }, ids);

  it("needs edit access to the host", async () => {
    expect(await forget("bob", [1])).toEqual({
      forgotten: [],
      refused: [{ hostId: 1, reason: "forbidden" }],
    });
    expect(await forget("dave", [1])).toEqual({
      forgotten: [],
      refused: [{ hostId: 1, reason: "not_found" }],
    });
    expect(await column(1, "hostKeyFingerprint")).toBe(first.hex);
    expect(audit.logAudit).not.toHaveBeenCalled();
  });

  it("removes the key and audits it", async () => {
    expect(await forget("carol", [1, 1, 2])).toEqual({
      forgotten: [1],
      refused: [{ hostId: 2, reason: "not_found" }],
    });
    expect(await listRows(1)).toMatchObject({
      hostKeyFingerprint: null,
      hostKeyFirstSeen: null,
      hostKeyTrustedBy: null,
    });
    expect(audit.logAudit).toHaveBeenCalledTimes(1);
    expect(audit.logAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "carol",
        action: "host_key_forgotten",
        resourceId: "1",
        ipAddress: "1.2.3.4",
      }),
    );
  });

  it("leaves a locked host alone", async () => {
    provideHostLocks("locker", "Locker", {
      isLocked: (id) => id === 1,
      note: () => null,
      allowManualCreate: () => true,
    });
    expect((await forget("alice", [1])).refused).toEqual([
      { hostId: 1, reason: "locked" },
    ]);
    expect(
      (await listKnownHosts("alice")).find((row) => row.hostId === 1),
    ).toMatchObject({ canForget: false });
    expect(await column(1, "hostKeyFingerprint")).toBe(first.hex);
  });
});

describe("importing a known_hosts file", () => {
  const file = [
    `10.0.0.1 ${second.line}`,
    `[10.0.0.2]:2222 ${first.line}`,
    `nowhere ${first.line}`,
    "@cert-authority * ssh-ed25519 AAAA",
  ].join("\n");

  it("previews new, conflicting and skipped lines without writing", async () => {
    const preview = await previewKnownHostsImport("alice", file);
    expect(
      preview.rows.map((row) => [row.hostId, row.status, row.canImport]),
    ).toEqual([
      [1, "conflict", true],
      [2, "new", true],
    ]);
    expect(preview.unmatched).toBe(1);
    expect(preview.skipped).toEqual([{ line: 4, reason: "cert_authority" }]);
    expect(await column(2, "hostKeyFingerprint")).toBeNull();
  });

  it("adds new keys and replaces a conflict only when ticked", async () => {
    const actor = { userId: "alice" };
    expect(await applyKnownHostsImport(actor, file, [])).toEqual({
      added: 1,
      replaced: 0,
      kept: 1,
    });
    expect(await column(1, "hostKeyFingerprint")).toBe(first.hex);
    expect(await column(2, "hostKeyTrustedBy")).toBe("alice");

    expect(await applyKnownHostsImport(actor, file, [1])).toEqual({
      added: 0,
      replaced: 1,
      kept: 0,
    });
    expect(await listRows(1)).toMatchObject({
      hostKeyFingerprint: second.hex,
      hostKeyChangedCount: 1,
      hostKeyTrustedBy: "alice",
      hostKeyFirstSeen: "2026-01-02T03:04:05.000Z",
    });
    expect((await previewKnownHostsImport("alice", file)).rows[0].status).toBe(
      "same",
    );
  });

  it("does not write hosts the caller may not edit", async () => {
    expect(await applyKnownHostsImport({ userId: "bob" }, file, [1])).toEqual({
      added: 0,
      replaced: 0,
      kept: 1,
    });
    expect(await column(1, "hostKeyFingerprint")).toBe(first.hex);
  });

  it("never imports a revoked key and names hosts that trust one", async () => {
    const preview = await previewKnownHostsImport(
      "alice",
      `@revoked * ${first.line}\n10.0.0.2 ${first.line}`,
    );
    expect(preview.rows).toEqual([]);
    expect(preview.revokedHosts).toEqual(["web"]);
  });
});

describe("exporting", () => {
  it("writes the visible keys and counts the ones it can't", async () => {
    expect(await exportKnownHosts("alice")).toEqual({
      content: `10.0.0.1 ${first.line}\n`,
      missing: 1,
    });
    expect(await exportKnownHosts("dave")).toEqual({
      content: "",
      missing: 0,
    });
  });
});
