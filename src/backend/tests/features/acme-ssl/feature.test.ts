/** The feature on a real database, serving HTTPS from a temp folder. */

import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { X509Certificate } from "node:crypto";
import express, { type Router } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/repositories/factory.js", async () => ({
  ...(await import("../audit-tools/stubs.js")).factory,
  createCurrentPluginPermissionGrantRepository: () => ({
    listByPlugin: async () =>
      ["kv:own", "secrets:own"].map((capability) => ({ capability })),
  }),
}));
vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      hasPermission: async (userId: string, permission: string) =>
        userId === "admin" && permission === "acme-ssl.manage",
    }),
  },
}));
vi.mock("../../../tls/nginx-reload.js", () => ({
  reloadNginxWithSSL: vi.fn(),
  persistSSLEnv: vi.fn(),
}));
const jobs = vi.hoisted(() => ({
  started: [] as unknown[],
  ended: [] as unknown[],
}));
vi.mock("../../../jobs/jobs.js", () => ({
  jobs: {
    start: (input: unknown) => {
      jobs.started.push(input);
      return {
        done: () => jobs.ended.push("done"),
        fail: (detail: unknown) => jobs.ended.push(detail),
      };
    },
  },
}));

import type { PluginNotification } from "../../../plugins/sdk/backend.js";
import { createPluginHandle } from "../../../plugins/ctx.js";
import { runAsActor } from "../../../plugins/actor.js";
import { sealForPlugin } from "../../../plugins/plugin-seal.js";
import {
  clearSettingsListeners,
  validateSettingsSave,
} from "../../../plugins/settings.js";
import { createFeatureContext } from "../../../features/context.js";
import { markPluginWasOff } from "../../../features/prior-state.js";
import type { FeatureContext } from "../../../features/types.js";
import { AcmeFailure } from "../../../features/acme-ssl/failure.js";
import { startWith } from "../../../features/acme-ssl/index.js";
import { manifest } from "../../../features/acme-ssl/manifest.js";
import type { RenewalAnswer } from "../../../features/acme-ssl/ari.js";
import type { AcmeRunner } from "../../../features/acme-ssl/runner.js";
import type { AcmeSettings } from "../../../features/acme-ssl/settings.js";
import {
  configureDirectHttps,
  getTlsStatus,
  resetTlsServiceForTests,
  stopTlsRenewal,
} from "../../../tls/tls-service.js";
import {
  auditLog,
  closeDatabase,
  exec,
  openDatabase,
  pluginSettings,
  storage,
} from "../audit-tools/stubs.js";
import { caIssuedPair, selfSignedPair } from "../../tls/test-certs.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DOMAIN = "termix.example.com";
const savedEnv = { ...process.env };

let dir: string;
let cleanups: Array<() => Promise<unknown>>;
let ctx: FeatureContext;
let runner: AcmeRunner;
let notifications: PluginNotification[];
let servers: https.Server[];
let router: Router;
const issue =
  vi.fn<
    (
      settings: AcmeSettings,
      replaces: string | null,
    ) => ReturnType<typeof caIssuedPair>
  >();
const renewalTime =
  vi.fn<
    (settings: AcmeSettings, pem: string, now: Date) => Promise<RenewalAnswer>
  >();
/** What an authority without renewal information comes down to. */
const noWindow = (askAgainAt = later(6 * HOUR)): RenewalAnswer => ({
  certificateId: null,
  window: null,
  askAgainAt,
  explanation: null,
});

const later = (ms: number) => new Date(Date.now() + ms);
const file = (name: string) => path.join(dir, "ssl", name);

async function serve(pair: { certificate: string; privateKey: string }) {
  await fs.mkdir(path.join(dir, "ssl"), { recursive: true });
  await fs.writeFile(file("termix.crt"), pair.certificate);
  await fs.writeFile(file("termix.key"), pair.privateKey);
  const server = (await configureDirectHttps((options) =>
    https.createServer(options, (_req, res) => res.end("ok")),
  ))!;
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address() as AddressInfo;
  return () =>
    new Promise<string>((resolve, reject) => {
      const socket = tls.connect(
        { host: "127.0.0.1", port, rejectUnauthorized: false },
        () => {
          resolve(socket.getPeerCertificate().fingerprint256);
          socket.end();
        },
      );
      socket.on("error", reject);
    });
}

const fingerprint = (pair: { certificate: string }) =>
  new X509Certificate(pair.certificate).fingerprint256;

async function start(settings: Record<string, unknown> = {}) {
  const handle = createPluginHandle(manifest.id, { activate: () => undefined });
  const context = createFeatureContext(manifest, handle);
  ctx = {
    ...context,
    http: { router: () => (router = express.Router()) },
    notify: {
      send: async (notification) => {
        notifications.push(notification);
        return { recipients: 1, delivered: 1, failures: [] };
      },
    },
  };
  for (const [key, value] of Object.entries(settings)) {
    await ctx.settings.set(key, value);
  }
  runner = await startWith(ctx, { issue, renewalTime });
  cleanups.push(() => handle.bag.disposeAll());
}

async function call(method: string, url: string, user = "admin") {
  const app = express();
  app.use((req, _res, next) => {
    (req as express.Request & { userId?: string }).userId = user;
    runAsActor(user, "request", () => next());
  });
  app.use((req, res, next) => router(req, res, next));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${port}${url}`, { method });
  const body = await response.json();
  server.closeAllConnections();
  server.close();
  return { status: response.status, body };
}

const ready = { domain: DOMAIN, autoRenew: true };

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "acme-ssl-"));
  process.env.DATA_DIR = dir;
  process.env.ENABLE_SSL = "true";
  delete process.env.SSL_CERT_PATH;
  delete process.env.SSL_KEY_PATH;
  delete process.env.TERMIX_SSL_TERMINATED_BY_NGINX;
  resetTlsServiceForTests();
  cleanups = [];
  notifications = [];
  servers = [];
  jobs.started.length = 0;
  jobs.ended.length = 0;
  issue.mockReset().mockImplementation(() => caIssuedPair(DOMAIN));
  renewalTime.mockReset().mockImplementation(async () => noWindow());
  await openDatabase();
  await exec(
    "INSERT INTO plugins (id, name, version, manifest_json) VALUES ('acme-ssl', 'ACME Certificates', '1.2.1', '{}')",
  );
});

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  clearSettingsListeners(manifest.id);
  await closeDatabase();
  process.env = { ...savedEnv };
  await fs.rm(dir, { recursive: true, force: true });
});

describe("renewing", () => {
  it("swaps a new certificate in with no restart", async () => {
    const served = await serve(
      await caIssuedPair(DOMAIN, { daysLeft: 5, daysOld: 85 }),
    );
    await start(ready);
    const next = await caIssuedPair(DOMAIN);
    issue.mockResolvedValueOnce(next);

    expect(await runner.check()).toBe(true);
    expect(await served()).toBe(fingerprint(next));
    expect(await runner.state()).toMatchObject({
      failures: 0,
      lastCode: null,
      lastIssuedAt: expect.any(String),
    });
    expect(await runner.check()).toBe(false);
    expect(issue).toHaveBeenCalledOnce();
    // Nobody needs to hear of a renewal that works.
    expect(notifications).toEqual([]);
  });

  it("keeps open connections open", async () => {
    await serve(await caIssuedPair(DOMAIN, { daysLeft: 1, daysOld: 5 }));
    const server = servers.at(-1)!;
    server.on("upgrade", (_req, socket) => {
      socket.write("HTTP/1.1 101 Switching Protocols\r\n\r\n");
      socket.on("data", (data) => socket.write(data));
    });
    const { port } = server.address() as AddressInfo;
    const terminal = tls.connect({
      host: "127.0.0.1",
      port,
      rejectUnauthorized: false,
    });
    const heard = () =>
      new Promise<string>((resolve) =>
        terminal.once("data", (data) => resolve(String(data))),
      );
    terminal.write(
      "GET / HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
    );
    expect(await heard()).toContain("101");

    await start(ready);
    expect(await runner.check()).toBe(true);
    terminal.write("still here");
    expect(await heard()).toBe("still here");
    terminal.destroy();
  });

  it("replaces the self-signed one, leaves a good one, and does nothing when off", async () => {
    await serve(await selfSignedPair());
    await start({ domain: DOMAIN });
    expect(await runner.check()).toBe(false);
    await ctx.settings.set("autoRenew", true);
    expect(await runner.check()).toBe(true);
    expect(await runner.check()).toBe(false);
  });

  it("keeps the working certificate when the request fails", async () => {
    const current = await caIssuedPair(DOMAIN, { daysLeft: 20, daysOld: 70 });
    const served = await serve(current);
    await start(ready);
    issue.mockRejectedValue(
      new AcmeFailure("unreachable", "Timeout during connect"),
    );

    expect(await runner.check()).toBe(false);
    expect(await served()).toBe(fingerprint(current));
    expect(await fs.readFile(file("termix.crt"), "utf8")).toBe(
      current.certificate,
    );
    expect(await runner.state()).toMatchObject({
      lastCode: "unreachable",
      lastError: "Timeout during connect",
      failures: 1,
    });
    // Quiet until a third of the 20 days that were left is gone.
    await runner.check(later(6 * DAY));
    expect(notifications).toEqual([]);
    await runner.check(later(7 * DAY));
    await runner.check(later(7 * DAY + 1000));
    expect(notifications).toEqual([
      expect.objectContaining({
        severity: "warning",
        audience: "admins",
        category: "acme-ssl.renewal_failed",
        body: expect.stringContaining("Port 80 of termix.example.com"),
      }),
    ]);
  });

  it("keeps the working certificate when the new one does not fit its key", async () => {
    const current = await caIssuedPair(DOMAIN, { daysLeft: 5, daysOld: 85 });
    const served = await serve(current);
    await start(ready);
    issue.mockResolvedValue({
      ...(await caIssuedPair(DOMAIN)),
      privateKey: (await caIssuedPair(DOMAIN)).privateKey,
    });

    await expect(runner.issue()).rejects.toMatchObject({ code: "install" });
    expect(await served()).toBe(fingerprint(current));
  });

  it("waits longer after each failure", async () => {
    await start(ready);
    issue.mockRejectedValue(new AcmeFailure("directory"));
    await runner.check();
    await runner.check(later(0.5 * HOUR));
    expect(issue).toHaveBeenCalledTimes(1);
    await runner.check(later(1.1 * HOUR));
    expect(issue).toHaveBeenCalledTimes(2);
    await runner.check(later(2 * HOUR));
    expect(issue).toHaveBeenCalledTimes(2);
    await runner.check(later(3.1 * HOUR));
    expect(issue).toHaveBeenCalledTimes(3);
  });

  it("stops asking before Let's Encrypt locks the domain out", async () => {
    await start(ready);
    issue.mockRejectedValue(new AcmeFailure("wrongAnswer"));
    for (let i = 0; i < 4; i++) await runner.issue().catch(() => undefined);
    await expect(runner.issue()).rejects.toMatchObject({ code: "tooSoon" });
    expect(issue).toHaveBeenCalledTimes(4);

    // Its own directory has no such limits.
    await ctx.settings.set("provider", "letsencrypt-staging");
    await expect(runner.issue()).rejects.toMatchObject({ code: "wrongAnswer" });
  });

  it("does not install a certificate after renewal was turned off", async () => {
    const current = await caIssuedPair(DOMAIN, { daysLeft: 5, daysOld: 85 });
    const served = await serve(current);
    await start(ready);
    issue.mockImplementationOnce(async () => {
      await stopTlsRenewal();
      return caIssuedPair(DOMAIN);
    });
    expect(await runner.check()).toBe(false);
    expect(await served()).toBe(fingerprint(current));
    expect(await ctx.settings.get("autoRenew")).toBe(false);
    expect((await getTlsStatus()).renewal).toBeNull();
    expect(notifications).toHaveLength(1);
    expect(notifications[0].category).toBe("acme-ssl.expiring");
  });

  it("warns once a day before any served certificate ends", async () => {
    await serve(
      await caIssuedPair("uploaded.example.com", { daysLeft: 5, daysOld: 85 }),
    );
    await start();
    await runner.check();
    await runner.check();
    expect(notifications).toHaveLength(1);
    await runner.check(later(DAY));
    expect(notifications).toHaveLength(2);
    expect(notifications[0]).toMatchObject({
      severity: "warning",
      category: "acme-ssl.expiring",
    });
  });
});

describe("when the certificate authority picks the time", () => {
  const window = (start: number, end: number) => ({
    ...noWindow(),
    certificateId: "key.serial",
    window: { start: later(start), end: later(end) },
  });
  const fresh = () => caIssuedPair(DOMAIN, { daysLeft: 80, daysOld: 10 });
  const renewsAt = async () => (await runner.renewsAt())!.getTime();

  it("renews inside its window and names the old certificate", async () => {
    await serve(await fresh());
    await start(ready);
    renewalTime.mockResolvedValue(window(20 * DAY, 21 * DAY));
    expect(await runner.check()).toBe(false);
    const at = await renewsAt();
    expect(at).toBeGreaterThanOrEqual(+later(20 * DAY) - 60_000);
    expect(at).toBeLessThanOrEqual(+later(21 * DAY));

    expect(await runner.check(new Date(at - HOUR))).toBe(false);
    expect(await runner.check(new Date(at + 1))).toBe(true);
    expect(issue).toHaveBeenCalledWith(
      expect.objectContaining({ domain: DOMAIN }),
      "key.serial",
    );
  });

  it("asks again when told to, and keeps the time it picked", async () => {
    await serve(await fresh());
    await start(ready);
    const answer = window(20 * DAY, 40 * DAY);
    renewalTime.mockResolvedValue(answer);
    await runner.check();
    const at = await renewsAt();
    await runner.check(later(5 * HOUR));
    expect(renewalTime).toHaveBeenCalledTimes(1);
    await runner.check(later(7 * HOUR));
    expect(renewalTime).toHaveBeenCalledTimes(2);
    expect(await renewsAt()).toBe(at);

    // Without an answer the last one still counts.
    renewalTime.mockResolvedValue(noWindow());
    await runner.check(later(14 * HOUR));
    expect(renewalTime).toHaveBeenCalledTimes(3);
    expect(await renewsAt()).toBe(at);
  });

  it("renews at once when the window moves to now", async () => {
    await serve(await fresh());
    await start(ready);
    renewalTime.mockResolvedValue({
      ...window(20 * DAY, 21 * DAY),
      askAgainAt: later(-1),
    });
    expect(await runner.check()).toBe(false);
    renewalTime.mockResolvedValue(window(-2 * HOUR, -HOUR));
    expect(await runner.check()).toBe(true);
  });

  it("never asks for one certificate after the other", async () => {
    await serve(await caIssuedPair(DOMAIN, { daysOld: 0 }));
    await start(ready);
    renewalTime.mockResolvedValue(window(-2 * HOUR, -HOUR));
    expect(await runner.check()).toBe(false);
    expect(await runner.check(later(DAY + HOUR))).toBe(true);
  });

  it("does not use the answer of another authority", async () => {
    await serve(await fresh());
    await start(ready);
    renewalTime.mockResolvedValue(window(20 * DAY, 21 * DAY));
    await runner.check();
    await ctx.settings.set("provider", "letsencrypt-staging");
    expect(await renewsAt()).toBeGreaterThan(+later(45 * DAY));
    await runner.issue();
    expect(issue).toHaveBeenCalledWith(expect.anything(), null);
  });

  it("without one renews after two thirds of the life", async () => {
    await serve(await caIssuedPair(DOMAIN, { daysLeft: 45, daysOld: 45 }));
    await start(ready);
    await runner.check();
    expect(Math.abs((await renewsAt()) - +later(15 * DAY))).toBeLessThan(
      60_000,
    );
    expect(await runner.check(later(14 * DAY))).toBe(false);
    expect(await runner.check(later(15 * DAY + HOUR))).toBe(true);
  });
});

describe("a certificate for six days", () => {
  it("raises no alert while it renews", async () => {
    await serve(await caIssuedPair(DOMAIN, { daysLeft: 2.1, daysOld: 3.9 }));
    await start(ready);
    await runner.check();
    await runner.check(later(0.2 * DAY));
    expect(issue).toHaveBeenCalledOnce();
    expect(notifications).toEqual([]);
  });

  it("is retried and reported in time", async () => {
    await serve(await caIssuedPair(DOMAIN, { daysLeft: 1.9, daysOld: 4.1 }));
    await start(ready);
    issue.mockRejectedValue(new AcmeFailure("directory"));
    const end = later(1.9 * DAY);
    for (let hour = 0; later(hour * HOUR) < end; hour++) {
      await runner.check(later(hour * HOUR + 1));
      if (hour < 14) expect(notifications).toEqual([]);
      if (hour === 16) {
        expect(notifications.at(-1)?.category).toBe("acme-ssl.renewal_failed");
      }
    }
    expect(issue.mock.calls.length).toBeGreaterThan(5);
    expect(
      notifications.find((sent) => sent.category === "acme-ssl.expiring")?.body,
    ).toMatch(/^\d+ hours left/);
  });
});

describe("a 26.12 setup", () => {
  const old = async (extra: Record<string, unknown> = {}) => {
    // Written the way the plugin did: settings, sealed token, state, account.
    for (const [key, value] of Object.entries({
      ...ready,
      email: "admin@example.com",
      provider: "letsencrypt",
      challengeType: "http-01",
      ...extra,
    })) {
      await pluginSettings().set(
        "acme-ssl",
        "admin",
        null,
        key,
        JSON.stringify(value),
      );
    }
    await storage().set(
      "acme-ssl",
      "state",
      JSON.stringify({
        lastAttemptAt: "2026-11-01T00:00:00.000Z",
        lastIssuedAt: "2026-10-01T00:00:00.000Z",
        lastError: "rate limited",
      }),
    );
    await storage().set(
      "acme-ssl",
      "account",
      JSON.stringify({
        directoryUrl: "https://acme-v02.api.letsencrypt.org/directory",
        sealedKey: await sealForPlugin("acme-ssl", "OLD KEY"),
        url: "https://acme-v02.api.letsencrypt.org/acme/acct/1",
      }),
    );
  };

  it("keeps renewing after the upgrade", async () => {
    const served = await serve(
      await caIssuedPair(DOMAIN, { daysLeft: 20, daysOld: 70 }),
    );
    await old();
    await start();

    expect((await getTlsStatus()).renewal?.pluginId).toBe("acme-ssl");
    expect(await runner.state()).toMatchObject({
      lastError: "rate limited",
      lastCode: "other",
      failures: 1,
    });
    const next = await caIssuedPair(DOMAIN);
    issue.mockResolvedValueOnce(next);
    expect(await runner.check()).toBe(true);
    expect(issue).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: DOMAIN,
        email: "admin@example.com",
        provider: "letsencrypt",
        challengeType: "http-01",
      }),
      null,
    );
    expect(await served()).toBe(fingerprint(next));
  });

  it("that used the DNS plugin is told once and keeps its certificate", async () => {
    const current = await caIssuedPair(DOMAIN, { daysLeft: 60 });
    const served = await serve(current);
    await old({ challengeType: "dns-plugin" });
    await start();
    await runner.check();
    await runner.check(later(2 * DAY));

    expect(issue).not.toHaveBeenCalled();
    expect(await served()).toBe(fingerprint(current));
    expect(notifications).toHaveLength(1);
    expect(notifications[0].body).toBe(
      "The DNS plugin is gone. Pick another way to prove the domain.",
    );
    expect((await call("GET", "/status")).body).toMatchObject({
      needsNewCheck: true,
      failure: { code: "dnsPlugin", detail: null, retryAt: null },
    });
  });

  it("with the plugin turned off stays off", async () => {
    await old();
    await markPluginWasOff("acme-ssl");
    await start();
    expect(await ctx.settings.get("autoRenew")).toBe(false);
    expect(await ctx.pluginWasOff.get()).toBe(false);
    expect(await runner.check()).toBe(false);
    expect(issue).not.toHaveBeenCalled();
  });
});

describe("the routes", () => {
  it("start a request as a job and show how it went", async () => {
    await serve(await selfSignedPair());
    await start(ready);
    expect(await call("POST", "/request")).toEqual({
      status: 202,
      body: { started: true },
    });
    await vi.waitFor(() => expect(jobs.ended).toEqual(["done"]));
    expect(jobs.started[0]).toMatchObject({
      ownerId: "admin",
      featureId: "acme-ssl",
      title: { params: { domain: DOMAIN } },
    });
    const { body } = await call("GET", "/status");
    expect(body).toMatchObject({
      running: false,
      autoRenew: true,
      needsNewCheck: false,
      failure: null,
      renewsAt: expect.any(String),
      tls: { enabled: true, port: 8443, certificate: { names: [DOMAIN] } },
    });
    const { logs } = await auditLog().listPage({
      filters: {},
      limit: 1,
      offset: 0,
    });
    expect(logs[0]).toMatchObject({
      action: "tls_certificate_issue",
      userId: "admin",
    });
  });

  it("show why a request failed", async () => {
    await start(ready);
    issue.mockRejectedValue(new AcmeFailure("caa", "CAA record forbids it"));
    await call("POST", "/request");
    await vi.waitFor(() =>
      expect(jobs.ended).toEqual([
        {
          key: "features.acme-ssl.failure.caa",
          params: { domain: DOMAIN },
        },
      ]),
    );
    expect((await call("GET", "/status")).body.failure).toEqual({
      code: "caa",
      detail: "CAA record forbids it",
      retryAt: expect.any(String),
    });
    // Someone was watching, so nobody else is told.
    expect(notifications).toEqual([]);
  });

  it("start one request at a time", async () => {
    await start(ready);
    let finish = () => {};
    issue.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      return caIssuedPair(DOMAIN);
    });
    await call("POST", "/request");
    await vi.waitFor(() => expect(issue).toHaveBeenCalled());
    expect((await call("GET", "/status")).body.running).toBe(true);
    expect((await call("POST", "/request")).body).toEqual({ started: false });
    finish();
    await vi.waitFor(() => expect(jobs.ended).toHaveLength(1));
    expect(issue).toHaveBeenCalledOnce();
  });

  it("refuse what can't work", async () => {
    await start();
    expect(await call("POST", "/request")).toMatchObject({
      status: 400,
      body: { code: "incomplete", missing: "domain" },
    });
    await ctx.settings.set("domain", DOMAIN);
    issue.mockRejectedValue(new AcmeFailure("wrongAnswer"));
    for (let i = 0; i < 4; i++) await runner.issue().catch(() => undefined);
    expect(await call("POST", "/request")).toMatchObject({
      status: 429,
      body: { code: "tooSoon", retryAt: expect.any(String) },
    });
    expect(jobs.started).toEqual([]);
  });

  it("need acme-ssl.manage", async () => {
    await start(ready);
    expect((await call("GET", "/status", "nobody")).status).toBe(403);
    expect((await call("POST", "/request", "nobody")).status).toBe(403);
    expect(issue).not.toHaveBeenCalled();
  });
});

describe("saving", () => {
  it("checks the form against what is saved", async () => {
    await start({ challengeType: "dns-cloudflare" });
    const check = (values: Record<string, unknown>) =>
      validateSettingsSave("acme-ssl", "admin", null, values);
    expect(await check({ domain: "*.example.com" })).toEqual({});
    expect(Object.keys(await check({ domain: "10.0.0.1" }))).toEqual([
      "domain",
    ]);
    expect(await check({ domain: "10.0.0.1", provider: "custom" })).toEqual({});
  });
});
