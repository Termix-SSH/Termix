/**
 * ctx.files.readSecret and readEnvFile never read the kernel's views of
 * processes and devices, where core's own environment lives.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  readConfigSecret,
  readPluginEnvFile,
} from "../../plugins/env-files.js";

let root: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "tmx-ghsa-5rh9-"));
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe.skipIf(process.platform !== "linux")("GHSA-5rh9-cfwg-289j", () => {
  it.each(["/proc/self/environ", "/proc/self/cmdline", "/proc/1/environ"])(
    "refuses %s as a secret file",
    async (file) => {
      await expect(
        readConfigSecret({ file }, { DATA_DIR: root }),
      ).rejects.toThrow(/system file/);
    },
  );

  it("refuses a link that ends in /proc", async () => {
    const link = path.join(root, "env-link");
    fs.symlinkSync("/proc/self/environ", link);
    await expect(
      readConfigSecret({ file: link }, { DATA_DIR: root }),
    ).rejects.toThrow(/system file/);
  });

  it("refuses an admin env file that points at /proc", async () => {
    await expect(
      readPluginEnvFile(
        {
          id: "hosts-config",
          env: [{ name: "HOSTS_FILE", file: true }],
        } as never,
        "HOSTS_FILE",
        { HOSTS_FILE: "/proc/self/environ", DATA_DIR: root },
      ),
    ).rejects.toThrow(/system file/);
  });

  it("still reads an ordinary secret file", async () => {
    const file = path.join(root, "token");
    fs.writeFileSync(file, "abc");
    await expect(
      readConfigSecret({ file }, { DATA_DIR: path.join(root, "data") }),
    ).resolves.toBe("abc");
  });
});
