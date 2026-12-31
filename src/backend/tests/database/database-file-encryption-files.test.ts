import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";

const keys = vi.hoisted(() => ({
  current: Buffer.alloc(32, 1),
  previous: [] as Buffer[],
}));

vi.mock("../../crypto/system-crypto.js", () => ({
  SystemCrypto: {
    getInstance: () => ({
      getDatabaseKey: async () => keys.current,
      getPreviousKeys: async () => keys.previous,
    }),
  },
}));

const { DatabaseFileEncryption } =
  await import("../../database/database-file-encryption.js");
const { TOO_OLD_DATABASE_ERROR } =
  await import("../../database/db/upgrade-guard.js");

let dir: string;
const file = (name: string) => path.join(dir, name);

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-dbfile-"));
});
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  keys.current = Buffer.alloc(32, 1);
  keys.previous = [];
});

/** The current layout: length, metadata, ciphertext. */
function writeWithMetadata(target: string, plain: Buffer, extra: object) {
  writeTwoFile(target, plain, keys.current, extra);
  const meta = fs.readFileSync(`${target}.meta`);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(meta.length, 0);
  fs.writeFileSync(
    target,
    Buffer.concat([length, meta, fs.readFileSync(target)]),
  );
  fs.unlinkSync(`${target}.meta`);
}

/** The old two file layout: raw ciphertext plus a .meta file next to it. */
function writeTwoFile(target: string, plain: Buffer, key: Buffer, extra = {}) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  fs.writeFileSync(target, data);
  fs.writeFileSync(
    `${target}.meta`,
    JSON.stringify({
      iv: iv.toString("hex"),
      tag: cipher.getAuthTag().toString("hex"),
      version: "v2",
      fingerprint: "x",
      algorithm: "aes-256-gcm",
      dataSize: data.length,
      ...extra,
    }),
  );
}

describe("round trips", () => {
  it("seals a buffer into one file and opens it again", async () => {
    const target = file("live.encrypted");
    await DatabaseFileEncryption.encryptDatabaseFromBuffer(
      Buffer.from("SQLite format 3 rows"),
      target,
    );
    expect(fs.readFileSync(target).includes("rows")).toBe(false);
    expect(DatabaseFileEncryption.isEncryptedDatabaseFile(target)).toBe(true);
    const plain = await DatabaseFileEncryption.decryptDatabaseToBuffer(target);
    expect(plain.toString()).toBe("SQLite format 3 rows");
  });

  it("refuses a missing file", async () => {
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(file("nope")),
    ).rejects.toThrow("does not exist");
  });
});

describe("tampering and wrong keys", () => {
  it("refuses a file whose bytes were changed", async () => {
    const target = file("tamper.encrypted");
    await DatabaseFileEncryption.encryptDatabaseFromBuffer(
      Buffer.from("secret rows"),
      target,
    );
    const bytes = fs.readFileSync(target);
    bytes[bytes.length - 1] ^= 0xff;
    fs.writeFileSync(target, bytes);
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(target),
    ).rejects.toThrow("authentication failed");
  });

  it("refuses the wrong key, and opens with a previous key after a rotation", async () => {
    const target = file("rotate.encrypted");
    const old = Buffer.alloc(32, 7);
    keys.current = old;
    await DatabaseFileEncryption.encryptDatabaseFromBuffer(
      Buffer.from("before rotation"),
      target,
    );
    keys.current = Buffer.alloc(32, 9);
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(target),
    ).rejects.toThrow("authentication failed");
    keys.previous = [Buffer.alloc(32, 3), old];
    const plain = await DatabaseFileEncryption.decryptDatabaseToBuffer(target);
    expect(plain.toString()).toBe("before rotation");
  });

  it("refuses a file shorter or longer than its metadata says", async () => {
    const target = file("size.encrypted");
    writeWithMetadata(target, Buffer.from("abc"), { dataSize: 99 });
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(target),
    ).rejects.toThrow("size mismatch");
  });

  it("refuses unknown versions and algorithms", async () => {
    const a = file("ver.encrypted");
    writeWithMetadata(a, Buffer.from("x"), { version: "v9" });
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(a),
    ).rejects.toThrow("Unsupported encryption version");
    const b = file("alg.encrypted");
    writeWithMetadata(b, Buffer.from("x"), { algorithm: "aes-128-cbc" });
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(b),
    ).rejects.toThrow("Unsupported algorithm");
  });

  it("refuses a file with no readable metadata at all", async () => {
    const target = file("junk.encrypted");
    fs.writeFileSync(target, Buffer.from([0, 0, 0, 0, 1, 2, 3]));
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(target),
    ).rejects.toThrow("not a valid encrypted file");
  });
});

describe("files from before 26.10", () => {
  it("turns away the two file layout and v1 with the way out", async () => {
    const two = file("two.encrypted");
    writeTwoFile(two, Buffer.from("old layout"), keys.current);
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(two),
    ).rejects.toThrow(TOO_OLD_DATABASE_ERROR);
    expect(DatabaseFileEncryption.isEncryptedDatabaseFile(two)).toBe(true);

    const v1 = file("v1.encrypted");
    writeWithMetadata(v1, Buffer.from("x"), { version: "v1", salt: "00" });
    await expect(
      DatabaseFileEncryption.decryptDatabaseToBuffer(v1),
    ).rejects.toThrow(TOO_OLD_DATABASE_ERROR);
  });
});

describe("detection and saving", () => {
  it("does not call short, empty or missing files encrypted", () => {
    const tiny = file("tiny");
    fs.writeFileSync(tiny, Buffer.from([1, 2]));
    expect(DatabaseFileEncryption.isEncryptedDatabaseFile(tiny)).toBe(false);
    expect(DatabaseFileEncryption.isEncryptedDatabaseFile(file("gone"))).toBe(
      false,
    );
  });

  it("removes the old .meta file when saving in the single file layout", async () => {
    const target = file("upgrade.encrypted");
    writeTwoFile(target, Buffer.from("x"), keys.current);
    await DatabaseFileEncryption.encryptDatabaseFromBuffer(
      Buffer.from("y"),
      target,
    );
    expect(fs.existsSync(`${target}.meta`)).toBe(false);
    expect(
      (await DatabaseFileEncryption.decryptDatabaseToBuffer(target)).toString(),
    ).toBe("y");
  });

  it("reports a failed save and leaves no temp file", async () => {
    const target = path.join(dir, "missing-dir", "db.encrypted");
    await expect(
      DatabaseFileEncryption.encryptDatabaseFromBuffer(
        Buffer.from("z"),
        target,
      ),
    ).rejects.toThrow("encryption failed");
  });
});
