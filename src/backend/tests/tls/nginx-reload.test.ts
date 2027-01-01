/** Reloading nginx with a stand-in for it, on the image's real template. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../logging/logger.js", () => ({
  authLogger: { info: vi.fn(), error: vi.fn() },
}));

const TEMPLATE = path.resolve("docker/nginx-https.conf");
const savedEnv = { ...process.env };
let dir: string;
let conf: string;

/** Answers `nginx -t` with this exit code. */
function fakeNginx(exitCode: number) {
  const bin = path.join(dir, "nginx");
  fs.writeFileSync(
    bin,
    `#!/bin/sh\necho "$1" >> "${dir}/calls"\n[ "$1" = "-t" ] && exit ${exitCode}\nexit 0\n`,
    { mode: 0o755 },
  );
}
const calls = () =>
  fs.readFileSync(path.join(dir, "calls"), "utf8").trim().split("\n");

async function reload() {
  vi.resetModules();
  const { reloadNginxWithSSL } = await import("../../tls/nginx-reload.js");
  return reloadNginxWithSSL();
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "nginx-reload-"));
  conf = path.join(dir, "nginx.conf");
  fs.writeFileSync(conf, "old config");
  fs.writeFileSync(path.join(dir, "nginx.pid"), "1");
  Object.assign(process.env, {
    PATH: `${dir}:${process.env.PATH}`,
    DATA_DIR: dir,
    PORT: "8080",
    SSL_PORT: "8443",
    TERMIX_NGINX_TEMPLATE: TEMPLATE,
    TERMIX_NGINX_CONF: conf,
    TERMIX_NGINX_PID: path.join(dir, "nginx.pid"),
  });
  for (const key of [
    "TRUSTED_PROXIES",
    "TERMIX_APP_DIR",
    "SSL_CERT_PATH",
    "SSL_KEY_PATH",
  ]) {
    delete process.env[key];
  }
  fakeNginx(0);
});

afterEach(() => {
  // Child processes only see the real process.env, so it is never swapped out.
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("reloadNginxWithSSL", () => {
  it("tests the new config, then reloads and remembers HTTPS", async () => {
    expect((await reload()).applied).toBe(true);
    expect(calls()).toEqual(["-t", "-s"]);
    const written = fs.readFileSync(conf, "utf8");
    expect(written).toContain("listen 8443 ssl default_server;");
    expect(written).toContain("set_real_ip_from 10.0.0.0/8;");
    expect(written).toContain("root /app/html;");
    expect(written).toContain("BEGIN HTTP_REDIRECT_SERVER");
    expect(fs.readFileSync(path.join(dir, ".env"), "utf8")).toContain(
      "ENABLE_SSL=true",
    );
  });

  it("keeps the trusted proxies, the web folder and one port", async () => {
    process.env.TRUSTED_PROXIES = "203.0.113.7, 2001:db8::/32,evil;";
    process.env.PORT = "8443";
    fs.writeFileSync(conf, "root /tmp/html;");
    expect((await reload()).applied).toBe(true);
    const written = fs.readFileSync(conf, "utf8");
    expect(written.match(/^ +set_real_ip_from .*/gm)).toEqual([
      "    set_real_ip_from 203.0.113.7;",
      "    set_real_ip_from 2001:db8::/32;",
    ]);
    expect(written).toContain("root /tmp/html;");
    expect(written).not.toContain("root /app/html;");
    expect(written).not.toContain("HTTP_REDIRECT_SERVER");
    expect(written.match(/listen 8443/g)).toHaveLength(1);
  });

  it("keeps listening on IPv6", async () => {
    fs.writeFileSync(conf, "listen [::]:8080;");
    expect((await reload()).applied).toBe(true);
    const written = fs.readFileSync(conf, "utf8");
    expect(written).toContain("listen [::]:8080;");
    expect(written).toContain("listen [::]:8443 ssl default_server;");
  });

  it("puts the old config back when the new one is broken", async () => {
    fakeNginx(1);
    expect((await reload()).applied).toBe(false);
    expect(fs.readFileSync(conf, "utf8")).toBe("old config");
    expect(calls()).toEqual(["-t"]);
  });

  it("says so when there is no nginx to reload", async () => {
    fs.rmSync(path.join(dir, "nginx.pid"));
    expect(await reload()).toMatchObject({
      applied: false,
      message: expect.stringContaining("could not find the nginx"),
    });
  });
});
