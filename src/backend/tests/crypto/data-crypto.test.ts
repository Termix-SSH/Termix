import { beforeAll, describe, expect, it, vi } from "vitest";

const keys = vi.hoisted(() => ({ dek: Buffer.alloc(32, 4) }));

vi.mock("../../database/db/connection.js", () => ({
  db: {},
  getDb: () => ({}),
}));

vi.mock("../../crypto/user-keys.js", () => ({
  UserKeyManager: {
    getInstance: () => ({
      tryGetUserDEK: (id: string) => (id === "u1" ? keys.dek : null),
      getUserDEK: (id: string) => {
        if (id !== "u1") throw new Error("locked");
        return keys.dek;
      },
    }),
  },
}));

const { DataCrypto } = await import("../../crypto/data-crypto.js");

beforeAll(() => DataCrypto.initialize());

describe("records", () => {
  it("encrypts only the secret fields and opens them again", () => {
    const record = { id: 7, name: "web", password: "pw", key: "KEY" };
    const sealed = DataCrypto.encryptRecord("ssh_data", record, "u1", keys.dek);
    expect(sealed.name).toBe("web");
    expect(sealed.password).not.toBe("pw");
    expect(sealed.key).not.toBe("KEY");
    expect(
      DataCrypto.decryptRecord("ssh_data", sealed, "u1", keys.dek),
    ).toEqual(record);
    expect(
      DataCrypto.decryptRecords("ssh_data", [sealed, sealed], "u1", keys.dek),
    ).toEqual([record, record]);
    expect(
      DataCrypto.decryptRecord("ssh_data", null as never, "u1", keys.dek),
    ).toBeNull();
    expect(
      DataCrypto.decryptRecords("ssh_data", "x" as never, "u1", keys.dek),
    ).toBe("x");
  });

  it("works through the user's unlocked key and refuses a locked user", () => {
    const sealed = DataCrypto.encryptRecordForUser(
      "ssh_data",
      { id: 1, password: "pw" },
      "u1",
    );
    expect(DataCrypto.decryptRecordForUser("ssh_data", sealed, "u1")).toEqual({
      id: 1,
      password: "pw",
    });
    expect(() =>
      DataCrypto.encryptRecordForUser("ssh_data", { id: 1 }, "u2"),
    ).toThrow("locked");
    expect(DataCrypto.getUserDataKey("u1")).toBe(keys.dek);
    expect(DataCrypto.getUserDataKey("u2")).toBeNull();
  });
});
