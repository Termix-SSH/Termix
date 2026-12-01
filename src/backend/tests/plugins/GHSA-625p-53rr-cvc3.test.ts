/**
 * A plugin's isolated window partition is only a label: core derives the real
 * session name from the plugin id, and Electron refuses any other name, so a
 * plugin can never open, restrict or clear the app's own session.
 */

import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";

const grants = new Map<string, string[]>();
const auditEntries: Array<Record<string, unknown>> = [];

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentPluginPermissionGrantRepository: () => ({
    listByPlugin: async (pluginId: string) =>
      (grants.get(pluginId) ?? []).map((capability) => ({
        pluginId,
        capability,
      })),
  }),
}));

vi.mock("../../utils/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => {
    auditEntries.push(entry);
  },
}));

const bridge = vi.hoisted(() => ({
  available: false,
  requestFromElectronMain: vi.fn(async () => ({ success: true as const })),
}));
vi.mock("../../utils/electron-ipc-bridge.js", () => ({
  isElectronIpcAvailable: () => bridge.available,
  requestFromElectronMain: bridge.requestFromElectronMain,
}));

import { createPluginContext, createPluginHandle } from "../../plugins/ctx.js";
import { invalidatePluginPermissionCache } from "../../plugins/permissions.js";
import { resetViewGrants } from "../../plugins/web-view-grants.js";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";

function manifestFor(pluginId: string, capabilities: string[]): PluginManifest {
  return {
    id: pluginId,
    name: pluginId,
    version: "1.0.0",
    description: "",
    author: { name: "test" },
    license: "MIT",
    category: "Productivity",
    engine: { termix: ">=2.9.0", api: "1" },
    capabilities,
  } as PluginManifest;
}

function contextFor(pluginId: string, capabilities: string[]) {
  const manifest = manifestFor(pluginId, capabilities);
  const handle = createPluginHandle(pluginId, { activate: () => {} });
  return { ctx: createPluginContext(manifest, handle), handle };
}

beforeEach(() => {
  grants.clear();
  auditEntries.length = 0;
  invalidatePluginPermissionCache();
  bridge.available = false;
  bridge.requestFromElectronMain.mockClear();
  resetViewGrants();
});
const { createIsolatedWindows } = createRequire(import.meta.url)(
  "../../../../electron/isolated-window.cjs",
);

describe("GHSA-625p-53rr-cvc3", () => {
  it("never forwards the partition name a plugin asked for", async () => {
    grants.set("demo", ["desktop:window"]);
    grants.set("other", ["desktop:window"]);
    bridge.available = true;
    const sent: string[] = [];
    for (const id of ["demo", "other"]) {
      const { ctx } = contextFor(id, ["desktop:window"]);
      await ctx.desktop.openIsolatedWindow({
        url: "https://example.test",
        partition: "persist:termix",
      });
      const calls = bridge.requestFromElectronMain.mock.calls as unknown as [
        string,
        { partition?: string },
      ][];
      sent.push(String(calls.at(-1)?.[1].partition));
    }
    for (const partition of sent) {
      expect(partition).toMatch(/^plugin-window-[0-9a-f]{64}$/);
    }
    expect(sent[0]).not.toBe(sent[1]);
  });

  it("refuses the app's own session in Electron main", async () => {
    const fromPartition = vi.fn();
    const manager = createIsolatedWindows({
      BrowserWindow: class {},
      session: { fromPartition },
      getMainWindow: () => ({}),
    });
    await expect(
      manager.open({
        url: "https://example.test",
        partition: "persist:termix",
      }),
    ).rejects.toThrow();
    expect(fromPartition).not.toHaveBeenCalled();
  });
});
