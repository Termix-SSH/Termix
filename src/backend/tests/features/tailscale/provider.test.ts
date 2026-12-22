import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/db/index.js", () => ({ getDb: vi.fn() }));
const adopt = vi.hoisted(() => vi.fn(async (_ctx: object) => {}));
const warn = vi.hoisted(() => vi.fn());
vi.mock("../../../features/tailscale/adopt.js", () => ({
  adoptDeviceList: adopt,
}));
vi.mock("../../../features/plugin-context.js", () => ({
  pluginContextFor: (feature: object) => ({
    ...feature,
    hosts: {},
    log: { warn },
  }),
}));

import { manifest } from "../../../features/tailscale/manifest.js";
import { start } from "../../../features/tailscale/index.js";
import { TAILSCALE_CHECK_TIMEOUT_MS } from "../../../features/tailscale/tailscale-check.js";
import {
  getSshAuthProvider,
  isQuickConnectAuthType,
  resetSshAuthRegistryForTests,
} from "../../../hosts/connect/auth-provider-registry.js";
import { sourceType } from "../../../hosts/sources/registry.js";
import { isBuiltInFeatureId } from "../../../features/list.js";
import type {
  SshAuthContext,
  SshAuthProvider,
  SshConnectHost,
} from "../../../hosts/connect/types.js";
import { startAuthFeature } from "../../fixtures/auth-feature.js";

const HOST: SshConnectHost = {
  id: 1,
  ip: "100.1.1.1",
  port: 22,
  username: "root",
  authType: "tailscale",
};

const CTX = {
  client: {},
  userId: "u1",
  hostId: 1,
  purpose: "terminal",
  interactive: true,
  log: () => {},
} as unknown as SshAuthContext;

const FAILED = new Error("All configured authentication methods failed");

let stop: (() => Promise<void>) | null = null;

async function register(): Promise<SshAuthProvider> {
  stop = (await startAuthFeature(manifest, start)).stop;
  return getSshAuthProvider("tailscale")!;
}

afterEach(async () => {
  await stop?.();
  stop = null;
  vi.clearAllMocks();
  resetSshAuthRegistryForTests();
});

describe("the built-in tailscale feature", () => {
  it("registers the tailscale auth type under its plugin id", async () => {
    expect(isBuiltInFeatureId("tailscale")).toBe(true);
    const provider = await register();
    expect(provider).toMatchObject({
      type: "tailscale",
      pluginId: "tailscale",
      labelKey: "hosts.filterAuthTailscale",
      quickConnect: true,
    });
    expect(isQuickConnectAuthType("tailscale")).toBe(true);
  });

  it("adds Tailscale and Headscale to the host sources", async () => {
    await register();
    for (const id of ["tailscale", "headscale"]) {
      expect(sourceType(id)).toMatchObject({ id, featureId: "tailscale" });
    }
    expect(adopt).toHaveBeenCalledTimes(1);
  });

  it("starts even when the old device list cannot be moved", async () => {
    adopt.mockRejectedValueOnce(new Error("disk full"));
    expect(await register()).toBeDefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("disk full"));
  });

  it("takes the auth type back on stop", async () => {
    await register();
    await stop!();
    stop = null;
    expect(getSshAuthProvider("tailscale")).toBeUndefined();
    expect(sourceType("tailscale")).toBeNull();
    expect(sourceType("headscale")).toBeNull();
  });

  it("turns off keyboard-interactive, with a long timeout for the terminal", async () => {
    const provider = await register();
    expect(provider.connectOptions?.(HOST, "terminal")).toMatchObject({
      tryKeyboard: false,
      readyTimeout: TAILSCALE_CHECK_TIMEOUT_MS,
      timeout: TAILSCALE_CHECK_TIMEOUT_MS,
    });
    expect(provider.connectOptions?.(HOST, "fleet")).toEqual({
      tryKeyboard: false,
    });
  });

  it("prepare always reports ready", async () => {
    const provider = await register();
    expect(await provider.prepare({}, HOST, CTX)).toEqual({ status: "ready" });
  });

  it("holds on a check banner, releases on the done banner, ignores a MOTD", async () => {
    const provider = await register();
    expect(
      provider.onBanner?.(
        "# Tailscale SSH requires an additional check.\n# To authenticate, visit: https://login.tailscale.com/a/abc123\n",
        HOST,
        CTX,
      ),
    ).toMatchObject({
      action: "hold",
      details: { url: "https://login.tailscale.com/a/abc123" },
    });
    expect(
      provider.onBanner?.(
        "Authentication checked with Tailscale SSH.",
        HOST,
        CTX,
      ),
    ).toEqual({ action: "release" });
    expect(
      provider.onBanner?.("Welcome to Ubuntu 24.04 LTS\n", HOST, CTX),
    ).toBeUndefined();
  });

  it("retries once in forced password mode, then gives a clear error", async () => {
    const provider = await register();
    const failure = {
      error: FAILED,
      canRetry: true,
      methodNotAvailable: false,
    };
    expect(
      provider.onAuthFailed?.(HOST, CTX, { ...failure, retries: 0 }),
    ).toMatchObject({ status: "retry", patch: { username: "root+password" } });
    expect(
      provider.onAuthFailed?.(HOST, CTX, { ...failure, retries: 1 }),
    ).toMatchObject({ status: "error", code: "failed" });
    expect(
      provider.onAuthFailed?.(HOST, CTX, {
        ...failure,
        retries: 0,
        canRetry: false,
      }),
    ).toMatchObject({ status: "error", code: "failed" });
    expect(
      provider.onAuthFailed?.(HOST, CTX, {
        ...failure,
        error: new Error("connection reset"),
        retries: 0,
      }),
    ).toBeUndefined();
  });

  it("refuses an auth type its manifest does not list", async () => {
    const { createFeatureAuth } = await import("../../../features/auth.js");
    const ctx = {
      id: "tailscale",
      manifest: { ...manifest, contributes: {} },
      disposables: { add: () => {} },
    } as never;
    const provider = await register();
    expect(() =>
      createFeatureAuth(ctx).registerSshAuthProvider({
        ...provider,
        type: "other",
      }),
    ).toThrow(/sshAuthTypes/);
  });
});
