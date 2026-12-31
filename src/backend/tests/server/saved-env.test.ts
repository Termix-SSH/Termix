import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const warn = vi.hoisted(() => vi.fn());
vi.mock("../../logging/logger.js", () => ({ systemLogger: { warn } }));

const { loadSavedEnv } = await import("../../server/saved-env.js");
const { envProblems } = await import("../../server/check-env.js");

let dir: string;
beforeEach(() => {
  warn.mockReset();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-saved-env-"));
  vi.stubEnv("DATA_DIR", dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

const save = (text: string) => fs.writeFileSync(path.join(dir, ".env"), text);

describe("loadSavedEnv", () => {
  it("does nothing without a file", () => {
    const env = { A: "1" };
    loadSavedEnv(env);
    expect(env).toEqual({ A: "1" });
  });

  it("uses the saved keys and says which one outside is not used", () => {
    save("ENCRYPTION_KEY=saved\nJWT_SECRET=same\n");
    const env = { ENCRYPTION_KEY: "outside", JWT_SECRET: "same" };
    loadSavedEnv(env);
    expect(env).toEqual({ ENCRYPTION_KEY: "saved", JWT_SECRET: "same" });
    expect(warn).toHaveBeenCalledTimes(1);
    const text = warn.mock.calls[0][0] as string;
    expect(text).toContain("ENCRYPTION_KEY");
    expect(text).not.toMatch(/JWT_SECRET|saved|outside/);
  });

  it("lets HTTPS be turned off and moved outside", () => {
    save("ENABLE_SSL=true\nSSL_PORT=8443\nSSL_DOMAIN=a.example\n");
    const env: NodeJS.ProcessEnv = { ENABLE_SSL: "false", SSL_PORT: "9443" };
    loadSavedEnv(env);
    expect(env).toEqual({
      ENABLE_SSL: "false",
      SSL_PORT: "9443",
      SSL_DOMAIN: "a.example",
    });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("envProblems", () => {
  it("names each wrong value and never prints it", () => {
    const problems = envProblems({
      ENABLE_SSL: "yes",
      PORT: "80a",
      LOG_LEVEL: "verbose",
      LOG_TIMESTAMP_FORMAT: "12h",
      AUDIT_LOG_FORWARD_URL: "syslog://x",
      TERMIX_SAFE_MODE: "please",
    });
    expect(problems).toHaveLength(6);
    expect(problems).toContain("ENABLE_SSL should be true or false");
    expect(problems.join()).not.toMatch(/yes|80a|verbose|12h|syslog|please/);
  });

  it("takes documented values, blank ones and ones not set", () => {
    expect(
      envProblems({
        ENABLE_SSL: "true",
        ALLOW_REGISTRATION: "FALSE",
        PORT: " 8080 ",
        LOG_LEVEL: "Debug",
        LOG_TIMESTAMP_FORMAT: "iso",
        AUDIT_LOG_FORWARD_URL: "https://logs.example",
        TERMIX_SAFE_MODE: "1",
        DATABASE_SLOW_QUERY_MS: "0",
        SSL_PORT: "",
      }),
    ).toEqual([]);
  });
});
