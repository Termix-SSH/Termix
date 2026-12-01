import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { createKeptWebLogins, STATE_FILE } =
  require("../../../../electron/kept-web-logins.cjs") as {
    createKeptWebLogins: (options: Record<string, unknown>) => {
      available: () => boolean;
      secret: () => string | null;
      remember: (name: string) => void;
      clear: () => Promise<{ cleared: boolean; saved: boolean }>;
    };
    STATE_FILE: string;
  };

let dir: string;
let available: boolean;
let clearFails: Set<string>;
const fromPartition = vi.fn((name: string) => ({
  clearStorageData: vi.fn(async () => {
    if (clearFails.has(name)) throw new Error("busy");
  }),
  clearCache: vi.fn(async () => {}),
  clearAuthCache: vi.fn(async () => {}),
  closeAllConnections: vi.fn(async () => {}),
}));
// Sealing is reversible here so the test can see the secret round trip.
const safeStorage = {
  isEncryptionAvailable: () => available,
  encryptString: (text: string) => Buffer.from(`sealed:${text}`),
  decryptString: (buffer: Buffer) => buffer.toString().replace(/^sealed:/, ""),
};

function make() {
  return createKeptWebLogins({
    fs,
    path,
    dir,
    safeStorage,
    session: { fromPartition },
  });
}
const state = () =>
  JSON.parse(fs.readFileSync(path.join(dir, STATE_FILE), "utf8"));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kept-logins-"));
  available = true;
  clearFails = new Set();
  fromPartition.mockClear();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("kept web logins (#1972)", () => {
  it("keeps one sealed secret across restarts", () => {
    const first = make().secret();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(state().key).not.toContain(first);
    expect(make().secret()).toBe(first);
  });

  it("keeps nothing without protected storage", () => {
    available = false;
    expect(make().secret()).toBeNull();
    expect(fs.existsSync(path.join(dir, STATE_FILE))).toBe(false);
  });

  it("clears every noted session and starts a new secret", async () => {
    const kept = make();
    const before = kept.secret();
    kept.remember("persist:embedded-login-a");
    kept.remember("persist:embedded-login-a");
    expect(state().partitions).toEqual(["persist:embedded-login-a"]);
    await expect(kept.clear()).resolves.toEqual({ cleared: true, saved: true });
    expect(fromPartition).toHaveBeenCalledWith("persist:embedded-login-a");
    expect(state().partitions).toEqual([]);
    expect(make().secret()).not.toBe(before);
  });

  it("keeps a session that failed to clear for the next try", async () => {
    const kept = make();
    kept.secret();
    kept.remember("persist:embedded-login-a");
    kept.remember("persist:embedded-login-b");
    clearFails.add("persist:embedded-login-b");
    await expect(kept.clear()).resolves.toEqual({
      cleared: false,
      saved: true,
    });
    expect(state().partitions).toEqual(["persist:embedded-login-b"]);
  });

  it("writes nothing when nothing was ever kept", async () => {
    await expect(make().clear()).resolves.toEqual({
      cleared: true,
      saved: true,
    });
    expect(fs.existsSync(path.join(dir, STATE_FILE))).toBe(false);
  });
});
