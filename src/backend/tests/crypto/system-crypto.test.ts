import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { databaseLogger } from "../../logging/logger.js";
import {
  ExternalSecretError,
  SystemCrypto,
} from "../../crypto/system-crypto.js";

const NAMES = [
  "DATA_DIR",
  "TERMIX_REQUIRE_EXTERNAL_SECRETS",
  ...["JWT_SECRET", "DATABASE_KEY", "ENCRYPTION_KEY"].flatMap((n) => [
    n,
    `${n}_FILE`,
    `${n}_PREVIOUS`,
    `${n}_PREVIOUS_FILE`,
  ]),
];
const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
const crypto = SystemCrypto.getInstance();
const hex = (byte: number) => Buffer.alloc(32, byte).toString("hex");
let dir: string;

beforeEach(() => {
  for (const n of NAMES) delete process.env[n];
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-syscrypto-"));
  process.env.DATA_DIR = dir;
  crypto.resetForTests();
});

afterAll(() => {
  for (const n of NAMES) {
    if (saved[n] === undefined) delete process.env[n];
    else process.env[n] = saved[n];
  }
  crypto.resetForTests();
});

const envFile = () => fs.readFileSync(path.join(dir, ".env"), "utf8");

describe("first start", () => {
  it("makes every key once and keeps them in .env", async () => {
    const jwt = await crypto.getJWTSecret();
    const db = await crypto.getDatabaseKey();
    const enc = await crypto.getEncryptionKey();
    expect(jwt).toHaveLength(64);
    expect(db).toHaveLength(32);
    expect(enc).toHaveLength(32);
    const content = envFile();
    expect(content).toContain(`JWT_SECRET=${jwt}`);
    expect(content).toContain(`DATABASE_KEY=${db.toString("hex")}`);
    if (process.platform !== "win32") {
      expect(fs.statSync(path.join(dir, ".env")).mode & 0o777).toBe(0o600);
    }

    crypto.resetForTests();
    for (const n of ["JWT_SECRET", "DATABASE_KEY", "ENCRYPTION_KEY"]) {
      delete process.env[n];
    }
    expect(await crypto.getJWTSecret()).toBe(jwt);
    expect((await crypto.getDatabaseKey()).equals(db)).toBe(true);
    expect((await crypto.getEncryptionKey()).equals(enc)).toBe(true);
  });

  it("replaces a too short secret in .env", async () => {
    fs.writeFileSync(path.join(dir, ".env"), "JWT_SECRET=short\n");
    const jwt = await crypto.getJWTSecret();
    expect(jwt).not.toBe("short");
    expect(envFile()).toContain(`JWT_SECRET=${jwt}`);
  });
});

describe("the .env file", () => {
  it("never makes new keys because the old ones could not be read", async () => {
    fs.mkdirSync(path.join(dir, ".env"));
    await expect(crypto.getEncryptionKey()).rejects.toThrow(
      "ENCRYPTION_KEY could not be loaded",
    );
    expect(process.env.ENCRYPTION_KEY).toBeUndefined();
  });

  it("keeps every other line when it adds a key", async () => {
    fs.writeFileSync(path.join(dir, ".env"), "PORT=9000\nMY_VALUE=1");
    const key = await crypto.getDatabaseKey();
    expect(envFile()).toMatch(/^PORT=9000\nMY_VALUE=1\n/);
    expect(envFile()).toContain(`\nDATABASE_KEY=${key.toString("hex")}\n`);
    expect(fs.readdirSync(dir)).toEqual([".env"]);
  });
});

describe("secrets from outside", () => {
  it("uses environment variables and _FILE secrets", async () => {
    process.env.JWT_SECRET = "j".repeat(64);
    process.env.DATABASE_KEY = hex(2);
    const file = path.join(dir, "enc.key");
    fs.writeFileSync(file, `${hex(3)}\n`);
    process.env.ENCRYPTION_KEY_FILE = file;
    expect(await crypto.getJWTSecret()).toBe("j".repeat(64));
    expect((await crypto.getDatabaseKey()).toString("hex")).toBe(hex(2));
    expect((await crypto.getEncryptionKey()).toString("hex")).toBe(hex(3));
    expect(fs.existsSync(path.join(dir, ".env"))).toBe(false);
    expect(await crypto.isExternalSecret("ENCRYPTION_KEY")).toBe(true);
    expect(await crypto.isExternalSecret("JWT_SECRET")).toBe(true);
  });

  it("refuses short secret files and keys that are not 64 hex characters", async () => {
    const file = path.join(dir, "jwt");
    fs.writeFileSync(file, "tiny");
    process.env.JWT_SECRET_FILE = file;
    await expect(crypto.getJWTSecret()).rejects.toThrow(
      "JWT_SECRET could not be loaded",
    );
    process.env.DATABASE_KEY = "z".repeat(64);
    await expect(crypto.getDatabaseKey()).rejects.toThrow(
      "DATABASE_KEY must contain",
    );
  });

  it("refuses to make keys when they must come from outside", async () => {
    process.env.TERMIX_REQUIRE_EXTERNAL_SECRETS = "true";
    await expect(crypto.getJWTSecret()).rejects.toThrow();
    await expect(crypto.getDatabaseKey()).rejects.toThrow();
    await expect(crypto.getEncryptionKey()).rejects.toThrow();
    expect(fs.existsSync(path.join(dir, ".env"))).toBe(false);
  });
});

describe("previous keys", () => {
  it("reads them from the environment, a file and .env", async () => {
    process.env.ENCRYPTION_KEY_PREVIOUS = `${hex(4)}, ${hex(5)}`;
    const file = path.join(dir, "prev");
    fs.writeFileSync(file, hex(6));
    process.env.ENCRYPTION_KEY_PREVIOUS_FILE = file;
    const keys = await crypto.getPreviousKeys("ENCRYPTION_KEY");
    expect(keys.map((k) => k.toString("hex"))).toEqual([
      hex(4),
      hex(5),
      hex(6),
    ]);

    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_FILE;
    fs.writeFileSync(
      path.join(dir, ".env"),
      `DATABASE_KEY_PREVIOUS=${hex(7)}\n`,
    );
    expect(
      (await crypto.getPreviousKeys("DATABASE_KEY")).map((k) =>
        k.toString("hex"),
      ),
    ).toEqual([hex(7)]);
    process.env.DATABASE_KEY_PREVIOUS = "nothex";
    await expect(crypto.getPreviousKeys("DATABASE_KEY")).rejects.toThrow(
      "64 hexadecimal",
    );
  });

  it("refuses a current key that is also listed as previous", async () => {
    process.env.ENCRYPTION_KEY = hex(8);
    process.env.ENCRYPTION_KEY_PREVIOUS = hex(8);
    await expect(crypto.getEncryptionKey()).rejects.toThrow(
      "ENCRYPTION_KEY_PREVIOUS",
    );
  });
});

describe("rotation", () => {
  it("rotates the JWT secret kept in .env", async () => {
    const before = await crypto.getJWTSecret();
    await crypto.rotateJWTSecret();
    const after = await crypto.getJWTSecret();
    expect(after).not.toBe(before);
    expect(envFile()).toContain(`JWT_SECRET=${after}`);
  });

  it("keeps the old encryption key as previous until forgotten", async () => {
    const first = await crypto.getEncryptionKey();
    const second = await crypto.rotateEncryptionKey();
    expect(second.equals(first)).toBe(false);
    expect(envFile()).toContain(
      `ENCRYPTION_KEY_PREVIOUS=${first.toString("hex")}`,
    );
    const third = await crypto.rotateEncryptionKey();
    expect(envFile()).toContain(
      `ENCRYPTION_KEY_PREVIOUS=${second.toString("hex")},${first.toString("hex")}`,
    );
    expect((await crypto.getEncryptionKey()).equals(third)).toBe(true);
    await crypto.forgetPreviousEncryptionKeys();
    expect(envFile()).toMatch(/^ENCRYPTION_KEY_PREVIOUS=$/m);
  });

  it("starts after a rotation that was cut off before the new key", async () => {
    const key = await crypto.getEncryptionKey();
    fs.appendFileSync(
      path.join(dir, ".env"),
      `ENCRYPTION_KEY_PREVIOUS=${key.toString("hex")}\n`,
    );
    delete process.env.ENCRYPTION_KEY;
    crypto.resetForTests();
    expect((await crypto.getEncryptionKey()).equals(key)).toBe(true);
    // The next pass drops the leftover, and a new rotation works.
    const next = await crypto.rotateEncryptionKey();
    expect(next.equals(key)).toBe(false);
    crypto.resetForTests();
    expect((await crypto.getEncryptionKey()).equals(next)).toBe(true);
  });

  it("refuses to rotate secrets that are set outside .env", async () => {
    process.env.JWT_SECRET = "x".repeat(64);
    await expect(crypto.rotateJWTSecret()).rejects.toBeInstanceOf(
      ExternalSecretError,
    );
    process.env.ENCRYPTION_KEY_FILE = path.join(dir, "k");
    await expect(crypto.rotateEncryptionKey()).rejects.toBeInstanceOf(
      ExternalSecretError,
    );
  });

  it("does nothing when there is no previous key to forget", async () => {
    await crypto.forgetPreviousEncryptionKeys();
    expect(fs.existsSync(path.join(dir, ".env"))).toBe(false);
  });
});

describe("secrets that are set but not used", () => {
  it("says a short one is ignored, without printing it", async () => {
    const warn = vi.spyOn(databaseLogger, "warn").mockReturnValue();
    process.env.JWT_SECRET = "too-short";
    expect(await crypto.getJWTSecret()).toHaveLength(64);
    const text = warn.mock.calls.map(([message]) => message).join("\n");
    expect(text).toContain("JWT_SECRET is set but has fewer than 64");
    expect(text).not.toContain("too-short");
    warn.mockRestore();
  });

  it("says a secret file loses to a value that is set too", async () => {
    const warn = vi.spyOn(databaseLogger, "warn").mockReturnValue();
    const file = path.join(dir, "jwt");
    fs.writeFileSync(file, hex(2));
    process.env.JWT_SECRET = hex(1);
    process.env.JWT_SECRET_FILE = file;
    expect(await crypto.getJWTSecret()).toBe(hex(1));
    expect(warn).toHaveBeenCalledTimes(1);

    crypto.resetForTests();
    fs.writeFileSync(file, hex(1));
    await crypto.getJWTSecret();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
