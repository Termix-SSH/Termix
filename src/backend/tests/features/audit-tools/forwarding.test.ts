import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/repositories/factory.js", () =>
  import("./stubs.js").then((m) => m.factory),
);
vi.mock("../../../rbac/permission-manager.js", () =>
  import("./stubs.js").then((m) => m.permissionManager),
);
vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);

import { createCurrentAuditLogRepository } from "../../../database/repositories/factory.js";
import { logAudit } from "../../../audit/audit-logger.js";
import { emitAuditEntry } from "../../../audit/audit-hooks.js";
import {
  MAX_PER_RUN,
  retryDelay,
  STATE_KEY,
  timing,
} from "../../../features/audit-tools/forwarder.js";
import {
  startAuditTools,
  startCollector,
  type Collector,
  type Running,
} from "./helpers.js";
import {
  closeDatabase,
  coreSettings,
  exec,
  oldEntry,
  openDatabase,
  pluginSettings,
  storage,
} from "./stubs.js";
import { clearSettingsListeners } from "../../../plugins/settings.js";
import { markPluginWasOff } from "../../../features/prior-state.js";
import { runAuditForwardingMigration } from "../../../upgrade/audit-forwarding-migration.js";

const real = { ...timing };
let app: Running | null = null;
let collector: Collector;

const act = (action: string) =>
  logAudit({
    userId: "admin",
    username: "root",
    action,
    resourceType: "host",
    resourceName: "web",
    ipAddress: "10.0.0.1",
    success: true,
  });
const got = () => collector.entries.map((entry) => entry.action);
const eventually = (check: () => void | Promise<void>, timeout = 9000) =>
  vi.waitFor(check, { timeout, interval: 20 });
const quiet = (ms = 250) => new Promise((resolve) => setTimeout(resolve, ms));
const saved = async () =>
  JSON.parse((await storage().get("audit-tools", STATE_KEY)) ?? "null");
const status = async () =>
  (await (await app!.request("GET", "/forwarding")).json()) as {
    state: string;
    source: string | null;
    sentAt: string | null;
    failure: { code: string; status?: number } | null;
  };

/** Saves the way an earlier run left them, without a settings listener. */
async function store(values: Record<string, unknown>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    await pluginSettings().set(
      "audit-tools",
      "admin",
      null,
      key,
      JSON.stringify(value),
    );
  }
}

async function restart(): Promise<Running> {
  await app?.stop();
  clearSettingsListeners("audit-tools");
  app = await startAuditTools();
  return app;
}

beforeEach(async () => {
  timing.settleMs = 100;
  timing.firstRetryMs = 400;
  await openDatabase();
  collector = await startCollector();
});

afterEach(async () => {
  await app?.stop();
  app = null;
  clearSettingsListeners("audit-tools");
  await collector.close();
  await closeDatabase();
  vi.unstubAllEnvs();
});

describe("audit forwarding", () => {
  it("sends each entry as it happens, in order and once", async () => {
    await oldEntry("before", "2026-12-01 10:00:00");
    await store({ url: collector.url, allowPrivate: true });
    await restart();
    await app!.save({ token: "abc" });
    await quiet(300);
    await Promise.all([act("one"), act("two"), act("three")]);
    await act("four");
    await eventually(() =>
      expect(got()).toEqual(["one", "two", "three", "four"]),
    );
    await quiet();
    expect(got()).toHaveLength(4);
    expect(collector.requests[0]).toMatchObject({
      authorization: "Bearer abc",
      type: "application/x-ndjson",
    });
    expect(collector.requests[0].body.endsWith("}\n")).toBe(true);
    expect(collector.entries[0]).toMatchObject({
      username: "root",
      resourceName: "web",
      ipAddress: "10.0.0.1",
      success: true,
      details: null,
    });
    expect(collector.entries[1].prevHash).toBe(collector.entries[0].hash);
    expect(await status()).toMatchObject({
      state: "ok",
      source: "settings",
      failure: null,
    });
    expect((await status()).sentAt).toMatch(/Z$/);
  });

  it("starts with new entries when it is turned on", async () => {
    await oldEntry("before", "2026-12-01 10:00:00");
    await restart();
    expect((await status()).state).toBe("off");
    expect(
      await app!.save({ url: collector.url, token: "", allowPrivate: true }),
    ).toEqual({});
    await eventually(async () => expect(await saved()).not.toBeNull());
    await act("first");
    await eventually(() => expect(got()).toEqual(["first"]));
  });

  it("keeps entries while the collector is down, tells admins once each way", async () => {
    await store({ url: collector.url, allowPrivate: true });
    await restart();
    await eventually(async () => expect(await saved()).not.toBeNull());
    collector.status = 503;
    await act("missed-1");
    await act("missed-2");
    await eventually(async () =>
      expect((await status()).failure).toEqual({
        code: "status",
        status: 503,
        since: expect.any(String),
      }),
    );
    // One lost request is not worth an alert.
    expect(app!.notifications).toHaveLength(0);
    // The planned retry is not cut short by new entries.
    await quiet();
    expect(collector.requests).toHaveLength(1);

    await eventually(() => expect(app!.notifications).toHaveLength(1));
    expect(app!.notifications[0]).toMatchObject({
      category: "audit-tools.forward-failed",
      audience: "admins",
      body: expect.stringContaining("HTTP 503"),
    });

    // A restart in the middle of the outage says nothing new.
    await restart();
    await eventually(() => expect(collector.requests.length).toBe(3));
    await quiet();
    expect(app!.notifications).toHaveLength(0);

    collector.status = 200;
    await restart();
    await eventually(() => expect(got()).toEqual(["missed-1", "missed-2"]));
    await eventually(() => expect(app!.notifications).toHaveLength(1));
    expect(app!.notifications[0].category).toBe(
      "audit-tools.forward-recovered",
    );
    expect((await status()).state).toBe("ok");
  }, 20_000);

  it("says when the audit log dropped entries that were waiting", async () => {
    await store({ url: collector.url, allowPrivate: true });
    await restart();
    await eventually(async () => expect(await saved()).not.toBeNull());
    collector.status = 503;
    for (const name of ["a", "b", "c"]) await act(name);
    await eventually(() => expect(app!.notifications).toHaveLength(1));
    await app!.stop();
    vi.stubEnv("AUDIT_LOG_MAX_ENTRIES", "3");
    await createCurrentAuditLogRepository().pruneNow();

    collector.status = 200;
    await restart();
    await eventually(() => expect(got()).toEqual(["b", "c"]));
    await eventually(() => expect(app!.notifications).toHaveLength(1));
    expect(app!.notifications[0].body).toContain("already dropped");
    expect((await saved()).lostSome).toBeUndefined();
  }, 20_000);

  it("sends no alert when alerts are off", async () => {
    await store({
      url: collector.url,
      allowPrivate: true,
      alertOnFailure: false,
    });
    collector.status = 401;
    await restart();
    await eventually(async () => expect(await saved()).not.toBeNull());
    await act("one");
    await eventually(() => expect(collector.requests).toHaveLength(2));
    await quiet();
    expect((await status()).failure).toMatchObject({ code: "denied" });
    expect(app!.notifications).toHaveLength(0);
  }, 15_000);

  it("catches up after a restart, with more than one batch", async () => {
    await store({ url: collector.url, allowPrivate: true });
    await restart();
    await eventually(async () => expect(await saved()).not.toBeNull());
    await act("live");
    await eventually(() => expect(got()).toEqual(["live"]));
    await app!.stop();
    app = null;
    for (let i = 0; i < 230; i += 1) await act(`down-${i}`);
    await restart();
    await eventually(() => expect(collector.entries).toHaveLength(231));
    await quiet();
    expect(new Set(collector.entries.map((entry) => entry.id)).size).toBe(231);
    expect(collector.entries.at(-1)!.action).toBe("down-229");
  });

  it("does not wait for the collector or fail the logged action", async () => {
    await store({ url: collector.url, allowPrivate: true });
    collector.status = 0;
    await restart();
    await eventually(async () => expect(await saved()).not.toBeNull());
    const before = Date.now();
    await act("one");
    await act("two");
    expect(Date.now() - before).toBeLessThan(500);
    await eventually(() => expect(collector.requests).toHaveLength(1));
    // A stop gives the open request a moment, then cuts it.
    const stopping = Date.now();
    await app!.stop();
    app = null;
    expect(Date.now() - stopping).toBeLessThan(3000);
    // Not the collector's fault, so not noted as a failure.
    expect((await saved()).failure).toBeNull();
  });

  it("passes on an entry that could not be stored", async () => {
    await store({ url: collector.url, allowPrivate: true });
    await restart();
    emitAuditEntry({
      userId: null,
      username: "system",
      action: "unstored",
      resourceType: "test",
      success: false,
    });
    await eventually(() =>
      expect(collector.entries).toEqual([
        expect.objectContaining({ id: null, hash: null, action: "unstored" }),
      ]),
    );
  });

  it("moves to a new address and stops when it is cleared", async () => {
    const second = await startCollector();
    try {
      await store({ url: collector.url, allowPrivate: true });
      await restart();
      await eventually(async () => expect(await saved()).not.toBeNull());
      await act("one");
      await eventually(() => expect(got()).toEqual(["one"]));
      await app!.save({ url: second.url });
      await act("two");
      await eventually(() =>
        expect(second.entries.map((entry) => entry.action)).toEqual(["two"]),
      );
      await app!.save({ url: "" });
      await act("three");
      await quiet(400);
      expect(second.entries).toHaveLength(1);
      expect(got()).toEqual(["one"]);
      expect((await status()).state).toBe("off");
    } finally {
      await second.close();
    }
  });

  it("refuses a private address until an admin allows it", async () => {
    await store({ url: collector.url });
    await restart();
    await eventually(async () => expect(await saved()).not.toBeNull());
    await act("one");
    await eventually(async () =>
      expect((await status()).failure?.code).toBe("private"),
    );
    expect(collector.requests).toHaveLength(0);
    await app!.save({ allowPrivate: true });
    await eventually(() => expect(got()).toEqual(["one"]));
  });

  it("uses the deployment variables until an address is saved", async () => {
    vi.stubEnv("AUDIT_LOG_FORWARD_URL", collector.url);
    vi.stubEnv("AUDIT_LOG_FORWARD_TOKEN", "from-env");
    await store({ allowPrivate: true });
    await restart();
    await eventually(async () => expect(await saved()).not.toBeNull());
    await act("one");
    await eventually(() => expect(got()).toEqual(["one"]));
    expect(collector.requests[0].authorization).toBe("Bearer from-env");
    expect((await status()).source).toBe("env");
  });

  it("backs off up to five minutes and bounds one run", () => {
    Object.assign(timing, real);
    expect([1, 2, 3, 7, 30].map(retryDelay)).toEqual([
      5000, 10_000, 20_000, 300_000, 300_000,
    ]);
    expect(MAX_PER_RUN).toBe(5000);
  });
});

describe("upgrade from the plugin", () => {
  it("goes on where the plugin stopped, with no gap and no repeats", async () => {
    await oldEntry("sent-1", "2026-12-01 09:00:00");
    await oldEntry("sent-2", "2026-12-01 10:00:00");
    await oldEntry("missed-same-day", "2026-12-01 10:00:07");
    await oldEntry("missed-later", "2026-12-02 08:00:00");
    await store({ url: collector.url, allowPrivate: true });
    await storage().set(
      "audit-tools",
      "forwardedUntil",
      JSON.stringify("2026-12-01T10:00:00.412Z"),
    );
    await restart();
    await act("new");
    await eventually(() =>
      expect(got()).toEqual(["missed-same-day", "missed-later", "new"]),
    );
    expect(await storage().get("audit-tools", "forwardedUntil")).toBeNull();
    await restart();
    await quiet();
    expect(collector.entries).toHaveLength(3);
  });

  it("carries on for a core that forwarded by itself", async () => {
    await coreSettings().set("audit_log_forward_url", collector.url);
    await coreSettings().set("audit_log_forward_token", "old-token");
    await store({ allowPrivate: true });
    // The plugin was never there, which seeding notes as off.
    await markPluginWasOff("audit-tools");
    await runAuditForwardingMigration();
    await restart();
    await eventually(async () => expect(await saved()).not.toBeNull());
    await act("one");
    await eventually(() => expect(got()).toEqual(["one"]));
    expect(collector.requests[0].authorization).toBe("Bearer old-token");
  });

  it("stays off when the plugin was off", async () => {
    vi.stubEnv("AUDIT_LOG_FORWARD_URL", collector.url);
    await store({ url: collector.url, token: "t", allowPrivate: true });
    await storage().set("audit-tools", "forwardedUntil", '"2026-12-01"');
    await markPluginWasOff("audit-tools");
    await restart();
    await act("one");
    await quiet();
    await restart();
    await act("two");
    await quiet();
    expect(collector.requests).toHaveLength(0);
    expect((await status()).state).toBe("off");

    await app!.save({ url: collector.url });
    await eventually(async () => expect(await saved()).not.toBeNull());
    await act("three");
    await eventually(() => expect(got()).toEqual(["three"]));
  });

  it("starts at the end when the old position can't be read", async () => {
    await oldEntry("before", "2026-12-01 10:00:00");
    await storage().set("audit-tools", "forwardedUntil", "{nope");
    await storage().set("audit-tools", STATE_KEY, "{nope");
    await store({ url: collector.url, allowPrivate: true });
    await restart();
    await eventually(async () => expect((await saved()).id).toBe(1));
    await exec("DELETE FROM plugin_storage WHERE key = 'nothing'");
    expect(collector.requests).toHaveLength(0);
  });
});
