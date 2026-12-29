/**
 * A sandboxed plugin can depend on a built-in feature and call a service it
 * provides: the dependency counts as installed, the requirement resolves, and
 * calls cross the same bridge with the same permission check as between
 * plugins.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("../../audit/audit-logger.js", () => ({ logAudit: async () => {} }));
vi.mock("../../database/db/connection.js", () => ({ getDb: vi.fn() }));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginStorageRepository: () => ({
    get: async () => null,
    set: async () => {},
    delete: async () => false,
    listKeys: async () => [],
  }),
}));
vi.mock("../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      hasPermission: async (userId: string, permission: string) =>
        userId === "alice" && permission === "totp.status",
    }),
  },
}));

import { createFeatureContext } from "../../features/context.js";
import { manifest as totpManifest } from "../../features/totp/manifest.js";
import {
  createPluginContext,
  createPluginHandle,
  disposePluginHandle,
} from "../../plugins/ctx.js";
import { PluginLoader } from "../../plugins/loader.js";
import type { PluginManifest } from "../../plugins/manifest.js";
import {
  clearServiceRegistry,
  resolveRequirements,
} from "../../plugins/service-registry.js";
import { PluginBridge } from "../../plugins/sandbox/bridge.js";
import type { Transport, Wire } from "../../plugins/sandbox/rpc.js";
import { SandboxTokenStore } from "../../plugins/sandbox/tokens.js";
import { createFixturePlugin } from "../plugins/fixture-plugin.js";

const SERVICE = "totp.status";

/** TOTP as a built-in that also provides a service. */
const provider: PluginManifest = {
  ...totpManifest,
  provides: [{ service: SERVICE, version: "1.2.0", permission: "totp.status" }],
};

const consumerOverrides = {
  engine: { termix: ">=2.9.0", api: "2" },
  capabilities: [],
  dependencies: { totp: "^1.0.0" },
  requires: [{ service: SERVICE, versionRange: "^1.0.0" }],
};

const cleanups: Array<() => void> = [];

afterEach(() => {
  clearServiceRegistry();
  delete process.env.TERMIX_BUNDLED_PLUGINS_DIR;
  delete process.env.DATA_DIR;
  while (cleanups.length) cleanups.pop()?.();
});

function tempRoot(prefix: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function startProvider() {
  const handle = createPluginHandle("totp", { activate: () => undefined });
  createFeatureContext(provider, handle).services.provide(SERVICE, {
    enrolled: async (userId: string) => userId === "alice",
  });
  return handle;
}

/** A bridge for the consumer, the way the supervisor builds one. */
function bridgeFor(manifest: PluginManifest) {
  const toHost: Array<(m: Wire) => void> = [];
  const replies: Wire[] = [];
  const transport: Transport = {
    send: (m) => replies.push(m),
    onMessage: (h) => toHost.push(h),
  };
  const tokens = new SandboxTokenStore();
  const ctx = createPluginContext(
    manifest,
    createPluginHandle(manifest.id, { activate: () => undefined }),
  );
  new PluginBridge(transport, {
    manifest,
    ctx,
    tokens,
    dialect: "sqlite",
    touch: () => {},
  });
  let id = 0;
  return async (m: string, a: unknown[], userId: string) => {
    const k = tokens.mint({ pluginId: manifest.id, userId, kind: "request" });
    const message = { t: "call", id: ++id, m, a, k } as Wire;
    toHost.forEach((h) => h(message));
    for (let i = 0; i < 40; i++) {
      const reply = replies.find(
        (r) => (r.t === "ok" || r.t === "err") && r.id === id,
      );
      if (reply)
        return reply as Wire & { v?: unknown; e?: { message: string } };
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error(`no reply to ${m}`);
  };
}

describe("a sandboxed plugin using a built-in's service", () => {
  it("counts the built-in as an installed dependency", async () => {
    const bundled = tempRoot("termix-bundled-");
    process.env.TERMIX_BUNDLED_PLUGINS_DIR = bundled;
    process.env.DATA_DIR = tempRoot("termix-data-");
    createFixturePlugin({
      id: "consumer",
      root: bundled,
      manifestOverrides: consumerOverrides,
    });
    const loader = new PluginLoader();
    await loader.loadAll();

    const { order, blocked } = loader.resolveOrder(["totp", "consumer"]);
    expect(blocked.size).toBe(0);
    expect(order.indexOf("totp")).toBeLessThan(order.indexOf("consumer"));
  });

  it("resolves the requirement and calls through the bridge", async () => {
    const consumer = { id: "consumer", ...consumerOverrides } as PluginManifest;
    expect(resolveRequirements(consumer).satisfied).toBe(false);

    const handle = startProvider();
    expect(resolveRequirements(consumer)).toMatchObject({ satisfied: true });

    const send = bridgeFor(consumer);
    const got = await send("services.get", [SERVICE], "alice");
    expect(got.t).toBe("ok");
    const ref = (got.v as { $svc: string }).$svc;

    expect(
      await send("services.call", [ref, "enrolled", ["alice"]], "alice"),
    ).toMatchObject({ t: "ok", v: true });
    expect(
      await send("services.call", [ref, "enrolled", ["alice"]], "bob"),
    ).toMatchObject({
      t: "err",
      e: { message: expect.stringContaining('"totp.status" permission') },
    });

    await disposePluginHandle(handle, "totp", { runDeactivate: false });
    expect(
      await send("services.call", [ref, "enrolled", ["alice"]], "alice"),
    ).toMatchObject({
      t: "err",
      e: { message: expect.stringContaining("no longer provided (was: totp)") },
    });
  });
});
