import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envFileValue, updateEnvFile } from "../../utils/env-file.js";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-env-"));
  file = path.join(dir, "data", ".env");
  vi.stubEnv("DATA_DIR", path.dirname(file));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("updateEnvFile", () => {
  it("makes the file for the owner only and keeps the other lines", () => {
    updateEnvFile({ JWT_SECRET: "a", DATABASE_KEY: "b" }, "Keys");
    updateEnvFile({ ENABLE_SSL: "true" }, "SSL");
    updateEnvFile({ JWT_SECRET: "$&c" }, "Keys");
    expect(fs.readFileSync(file, "utf8")).toBe(
      "# Termix Auto-generated Configuration\n\n# Keys\nJWT_SECRET=$&c\nDATABASE_KEY=b\n\n# SSL\nENABLE_SSL=true\n",
    );
    if (process.platform !== "win32") {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    }
    expect(fs.readdirSync(path.dirname(file))).toEqual([".env"]);
    expect(envFileValue("JWT_SECRET")).toBe("$&c");
    expect(envFileValue("MISSING")).toBeNull();
  });

  it("never replaces a file it can't read", () => {
    // A folder in its place fails to read for every user, root too.
    fs.mkdirSync(file, { recursive: true });
    expect(() => updateEnvFile({ ENABLE_SSL: "true" }, "SSL")).toThrow();
    expect(fs.statSync(file).isDirectory()).toBe(true);
  });

  it("leaves the old file when the new one can't be put in place", () => {
    updateEnvFile({ ENCRYPTION_KEY: "old" }, "Keys");
    vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("disk"), { code: "EIO" });
    });
    expect(() => updateEnvFile({ ENCRYPTION_KEY: "new" }, "Keys")).toThrow(
      "disk",
    );
    expect(envFileValue("ENCRYPTION_KEY")).toBe("old");
    expect(fs.readdirSync(path.dirname(file))).toEqual([".env"]);
  });

  it("writes into a file mounted on its own", () => {
    updateEnvFile({ A: "1" }, "Keys");
    vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    });
    updateEnvFile({ A: "2" }, "Keys");
    expect(envFileValue("A")).toBe("2");
  });
});
