/**
 * Renewals against Pebble, Let's Encrypt's own test server, behind a real
 * nginx with the image's config. Skipped unless both are set:
 *   TERMIX_PEBBLE_DIR  a folder with the pebble and pebble-challtestsrv binaries
 *   TERMIX_NGINX_BIN   the nginx binary
 * scripts/pebble/run.sh downloads Pebble and runs this.
 */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import tls from "node:tls";
import express from "express";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import WebSocket, { WebSocketServer } from "ws";

// The nginx module reads DATA_DIR when it loads.
const dir = await vi.hoisted(async () => {
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const made = mkdtempSync(`${tmpdir()}/pebble-`);
  process.env.DATA_DIR = made;
  return made;
});
vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../audit/audit-logger.js", () => ({ logAudit: vi.fn() }));

import type { PluginNotification } from "../../../plugins/sdk/backend.js";
import { askRenewalTime } from "../../../features/acme-ssl/ari.js";
import { issueCertificate } from "../../../features/acme-ssl/issue.js";
import {
  createAcmeRunner,
  type AcmeRunner,
} from "../../../features/acme-ssl/runner.js";
import { acmeChallengeHandler } from "../../../tls/acme-challenges.js";
import { getTlsStatus } from "../../../tls/tls-service.js";
import { selfSignedPair } from "../../tls/test-certs.js";

const PEBBLE = process.env.TERMIX_PEBBLE_DIR ?? "";
const NGINX = process.env.TERMIX_NGINX_BIN ?? "";
const live = it.skipIf(!PEBBLE || !NGINX);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DOMAIN = "termix.example.com";
const savedEnv = { ...process.env };
const file = (name: string) => path.join(dir, name);

const running: ChildProcess[] = [];
const ports = { api: 0, manage: 0, dns: 0, dnsApi: 0, http: 0, https: 0 };
let backend: http.Server;
let pebble: ChildProcess;
let log = "";
let settings: Map<string, unknown>;
let notifications: PluginNotification[];
let runner: AcmeRunner;

async function freePort(): Promise<number> {
  const server = net.createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function run(command: string, args: string[], env = {}): ChildProcess {
  const child = spawn(command, args, { env: { ...process.env, ...env } });
  child.stdout?.on("data", (data) => (log += data));
  child.stderr?.on("data", (data) => (log += data));
  running.push(child);
  return child;
}

const manage = (route: string, init?: RequestInit) =>
  fetch(`https://127.0.0.1:${ports.manage}${route}`, init);

/** What someone gets who opens Termix by address, so with no server name. */
function served(): Promise<{ trusted: boolean; fingerprint: string }> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      { host: "127.0.0.1", port: ports.https, rejectUnauthorized: false },
      () => {
        const { fingerprint256 } = socket.getPeerCertificate();
        resolve({ trusted: socket.authorized, fingerprint: fingerprint256 });
        socket.destroy();
      },
    );
    socket.on("error", reject);
  });
}

/** nginx takes a moment to swap its workers after a reload. */
const isServed = (fingerprint: string, trusted: boolean) =>
  vi.waitFor(
    async () => expect(await served()).toEqual({ trusted, fingerprint }),
    { timeout: 5000, interval: 50 },
  );

const certificate = async () => (await getTlsStatus()).certificate!;
const later = (ms: number) => new Date(Date.now() + ms);

beforeAll(async () => {
  if (!PEBBLE || !NGINX) return;
  for (const name of Object.keys(ports) as Array<keyof typeof ports>) {
    ports[name] = await freePort();
  }

  const app = express();
  app.get("/.well-known/acme-challenge/:token", acmeChallengeHandler);
  backend = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => backend.once("listening", resolve));
  const terminals = new WebSocketServer({ server: backend });
  terminals.on("connection", (socket) =>
    socket.on("message", (data) => socket.send(String(data))),
  );

  // The image's config, on this machine's folders and ports.
  const template = fs
    .readFileSync(path.resolve("docker/nginx-https.conf"), "utf8")
    .replace("include /etc/nginx/mime.types;", "")
    .replaceAll("/tmp/nginx/", `${dir}/`)
    .replace(
      "127.0.0.1:30001",
      `127.0.0.1:${(backend.address() as AddressInfo).port}`,
    );
  fs.writeFileSync(file("template"), template);
  fs.mkdirSync(file("bin"));
  fs.symlinkSync(path.resolve(NGINX), file("bin/nginx"));
  Object.assign(process.env, {
    PATH: `${file("bin")}:${process.env.PATH}`,
    PORT: String(ports.http),
    SSL_PORT: String(ports.https),
    SSL_CERT_PATH: file("termix.crt"),
    SSL_KEY_PATH: file("termix.key"),
    ENABLE_SSL: "true",
    TERMIX_SSL_TERMINATED_BY_NGINX: "true",
    TERMIX_NGINX_TEMPLATE: file("template"),
    TERMIX_NGINX_CONF: file("nginx.conf"),
    TERMIX_NGINX_PID: file("nginx.pid"),
  });
  const first = await selfSignedPair();
  fs.writeFileSync(file("termix.crt"), first.certificate);
  fs.writeFileSync(file("termix.key"), first.privateKey);
  const { renderNginxTemplate } = await import("../../../tls/nginx-reload.js");
  fs.writeFileSync(
    file("nginx.conf"),
    renderNginxTemplate(template, {
      port: String(ports.http),
      sslPort: String(ports.https),
      certPath: file("termix.crt"),
      keyPath: file("termix.key"),
    }),
  );
  run(file("bin/nginx"), ["-c", file("nginx.conf"), "-g", "daemon off;"]);

  const own = await selfSignedPair("127.0.0.1");
  fs.writeFileSync(file("pebble.crt"), own.certificate);
  fs.writeFileSync(file("pebble.key"), own.privateKey);
  fs.writeFileSync(
    file("pebble.json"),
    JSON.stringify({
      pebble: {
        listenAddress: `127.0.0.1:${ports.api}`,
        managementListenAddress: `127.0.0.1:${ports.manage}`,
        certificate: file("pebble.crt"),
        privateKey: file("pebble.key"),
        httpPort: ports.http,
        tlsPort: ports.https,
        retryAfter: { authz: 1, order: 1 },
        profiles: {
          default: { description: "90 days", validityPeriod: 7_776_000 },
          shortlived: { description: "6 days", validityPeriod: 518_400 },
        },
      },
    }),
  );
  run(path.join(PEBBLE, "pebble-challtestsrv"), [
    "-dnsserver",
    `127.0.0.1:${ports.dns}`,
    "-management",
    `127.0.0.1:${ports.dnsApi}`,
    "-defaultIPv6",
    "",
    ...["-http01", "", "-https01", "", "-tlsalpn01", "", "-doh", ""],
  ]);
  pebble = run(
    path.join(PEBBLE, "pebble"),
    ["-config", file("pebble.json"), "-dnsserver", `127.0.0.1:${ports.dns}`],
    { PEBBLE_VA_NOSLEEP: "1", PEBBLE_AUTHZREUSE: "0" },
  );

  const trusted = tls.getCACertificates();
  tls.setDefaultCACertificates([...trusted, own.certificate]);
  await vi.waitFor(async () => expect((await manage("/roots/0")).ok), {
    timeout: 20_000,
    interval: 200,
  });
  const root = await (await manage("/roots/0")).text();
  tls.setDefaultCACertificates([...trusted, own.certificate, root]);
  await vi.waitFor(served, { timeout: 10_000, interval: 200 });
}, 60_000);

afterAll(async () => {
  for (const child of running) child.kill();
  backend?.closeAllConnections();
  backend?.close();
  for (const key of Object.keys(process.env)) {
    if (!(key in savedEnv)) delete process.env[key];
  }
  Object.assign(process.env, savedEnv);
  fs.rmSync(dir, { recursive: true, force: true });
});

const kv = () => {
  const store = new Map<string, unknown>();
  return {
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: unknown) => void store.set(key, value),
  };
};

beforeEach(() => {
  settings = new Map<string, unknown>([
    ["autoRenew", true],
    ["domain", DOMAIN],
    ["provider", "custom"],
    ["directoryUrl", `https://127.0.0.1:${ports.api}/dir`],
  ]);
  notifications = [];
  const store = kv() as never;
  runner = createAcmeRunner(
    {
      id: "acme-ssl",
      manifest: { name: "Automatic certificate" },
      settings: { get: async (key: string) => settings.get(key) },
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      notify: {
        send: async (sent: PluginNotification) => {
          notifications.push(sent);
        },
      },
    } as never,
    store,
    {
      issue: (values, replaces) =>
        issueCertificate(values, { kv: store, warn: vi.fn() }, replaces),
      renewalTime: askRenewalTime,
    },
  );
});

/** Pebble's answer for the certificate in use from now on. */
const answerWith = async (answer: string) => {
  const sent = await manage("/set-renewal-info/", {
    method: "POST",
    body: JSON.stringify({
      certificate: fs.readFileSync(file("termix.crt"), "utf8"),
      ariResponse: answer,
    }),
  });
  expect(sent.status).toBe(200);
};
const windowNow = () =>
  JSON.stringify({
    suggestedWindow: { start: later(-2 * HOUR), end: later(-HOUR) },
  });

live(
  "a domain gets one and renews it when the authority says",
  { timeout: 60_000 },
  async () => {
    await runner.issue();
    const first = await certificate();
    expect(first.names).toEqual([DOMAIN]);
    // Not trusted here: for the address, it is only for the domain.
    await isServed(first.fingerprint, false);

    // Pebble's window is a day around two thirds, and was asked for already.
    const start = Date.parse(first.notBefore);
    const life = Date.parse(first.notAfter) - start;
    const at = (await runner.renewsAt())!.getTime();
    expect(Math.abs(at - (start + (life * 2) / 3))).toBeLessThan(1.1 * DAY);
    expect(await runner.check(later(DAY))).toBe(false);

    await answerWith(windowNow());
    expect(await runner.check(later(1.5 * DAY))).toBe(true);
    const second = await certificate();
    expect(second.fingerprint).not.toBe(first.fingerprint);
    await isServed(second.fingerprint, false);
    // The order named the first one.
    expect(log).toMatch(/has been marked as replaced/);
    expect(notifications).toEqual([]);
  },
);

live(
  "an answer that makes no sense leaves it at two thirds of the life",
  { timeout: 60_000 },
  async () => {
    await runner.issue();
    // A new start: nothing is known about the certificate yet.
    await answerWith("{ nonsense");
    const cert = await certificate();
    const answer = await askRenewalTime(
      {
        autoRenew: true,
        domain: DOMAIN,
        email: "",
        provider: "custom",
        directoryUrl: String(settings.get("directoryUrl")),
        challengeType: "http-01",
        cloudflareToken: "",
      },
      fs.readFileSync(file("termix.crt"), "utf8"),
      new Date(),
    );
    expect(answer.window).toBeNull();
    const life = Date.parse(cert.notAfter) - Date.parse(cert.notBefore);
    expect(
      await runner.check(new Date(Date.parse(cert.notBefore) + 0.9 * life)),
    ).toBe(true);
  },
);

live(
  "an IP address gets a short one, and renewals drop no terminal",
  { timeout: 90_000 },
  async () => {
    settings.set("domain", "127.0.0.1");
    await runner.issue();
    let cert = await certificate();
    expect(cert.names).toEqual(["127.0.0.1"]);
    const days = (Date.parse(cert.notAfter) - Date.parse(cert.notBefore)) / DAY;
    expect(days).toBeCloseTo(6, 1);
    await isServed(cert.fingerprint, true);

    // The old nginx worker may still answer the first try.
    const terminal = await vi.waitFor(
      () =>
        new Promise<WebSocket>((resolve, reject) => {
          const socket = new WebSocket(
            `wss://127.0.0.1:${ports.https}/plugin-ws/ssh-terminal/x`,
          );
          socket.once("open", () => resolve(socket));
          socket.once("error", reject);
        }),
      { timeout: 5000 },
    );
    const closed = vi.fn();
    terminal.on("close", closed);
    const echo = (text: string) =>
      new Promise<string>((resolve) => {
        terminal.once("message", (data) => resolve(String(data)));
        terminal.send(text);
      });

    for (let round = 1; round <= 3; round++) {
      expect(await echo(`before ${round}`)).toBe(`before ${round}`);
      await answerWith(windowNow());
      expect(await runner.check(later(DAY))).toBe(true);
      const next = await certificate();
      expect(next.fingerprint).not.toBe(cert.fingerprint);
      cert = next;
      await isServed(next.fingerprint, true);
      expect(await echo(`after ${round}`)).toBe(`after ${round}`);
    }
    expect(closed).not.toHaveBeenCalled();
    expect(notifications).toEqual([]);
    terminal.close();
  },
);

live(
  "an authority that is down leaves the certificate and tells admins",
  { timeout: 90_000 },
  async () => {
    settings.set("domain", "127.0.0.1");
    await runner.issue();
    const cert = await certificate();
    pebble.kill();
    await new Promise((resolve) => pebble.once("exit", resolve));

    const due = Date.parse(cert.notBefore) + 5.01 * DAY;
    expect(await runner.check(new Date(due))).toBe(false);
    expect((await runner.state()).lastCode).toBe("directory");
    expect(notifications.map((sent) => sent.category)).toContain(
      "acme-ssl.renewal_failed",
    );
    await isServed(cert.fingerprint, true);
  },
);
