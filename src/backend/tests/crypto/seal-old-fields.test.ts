import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { FieldCrypto } from "../../crypto/field-crypto.js";
import { sealOldFields } from "../../crypto/seal-old-fields.js";

const key = Buffer.alloc(32, 7);

function world() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE ssh_data (id INTEGER PRIMARY KEY, user_id TEXT, name TEXT,
      password TEXT, key TEXT, key_password TEXT, sudo_password TEXT,
      socks5_password TEXT, updated_at TEXT DEFAULT 'before');
    CREATE TABLE ssh_credentials (id INTEGER PRIMARY KEY, user_id TEXT,
      password TEXT, key TEXT, key_password TEXT, private_key TEXT,
      public_key TEXT, updated_at TEXT DEFAULT 'before');
  `);
  return db;
}

describe("sealOldFields", () => {
  it("seals every plaintext secret once and nothing else", () => {
    const db = world();
    const sealed = FieldCrypto.encryptField("x", key, "2", "password");
    db.prepare(
      "INSERT INTO ssh_data (id, user_id, name, password, sudo_password, socks5_password) VALUES (1, 'u1', 'web', 'pw', 'sudo', 'proxy'), (2, 'u1', 'db', ?, NULL, NULL), (3, 'u2', 'other', 'theirs', NULL, NULL)",
    ).run(sealed);
    db.prepare(
      "INSERT INTO ssh_credentials (id, user_id, private_key) VALUES (9, 'u1', 'old-key')",
    ).run();

    expect(sealOldFields("u1", key, db)).toBe(2);

    const host = (id: number) =>
      db.prepare("SELECT * FROM ssh_data WHERE id = ?").get(id) as Record<
        string,
        string
      >;
    const open = (value: string, id: string, name: string) =>
      FieldCrypto.decryptField(value, key, id, name);
    expect(open(host(1).password, "1", "password")).toBe("pw");
    expect(open(host(1).sudo_password, "1", "sudoPassword")).toBe("sudo");
    expect(open(host(1).socks5_password, "1", "socks5Password")).toBe("proxy");
    expect(host(1).name).toBe("web");
    expect(host(2)).toMatchObject({ password: sealed, updated_at: "before" });
    expect(host(3).password).toBe("theirs");
    const credential = db
      .prepare("SELECT private_key AS v FROM ssh_credentials")
      .get() as { v: string };
    expect(open(credential.v, "9", "privateKey")).toBe("old-key");

    expect(sealOldFields("u1", key, db)).toBe(0);
  });
});
