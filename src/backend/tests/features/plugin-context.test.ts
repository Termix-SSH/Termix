import { describe, expect, it, vi } from "vitest";

const { disposePluginHandle } = vi.hoisted(() => ({
  disposePluginHandle: vi.fn(),
}));
vi.mock("../../plugins/ctx.js", () => ({
  createPluginHandle: vi.fn(() => ({ handle: true })),
  disposePluginHandle,
  createPluginContext: vi.fn(() => ({
    kv: { get: "plugin kv" },
    log: { info: "plugin info", child: "plugin child" },
    http: { router: "plugin router", other: "kept" },
    ws: { route: "plugin route", upgrade: "plugin upgrade" },
    services: { provide: "plugin provide", get: "plugin get" },
    disposables: { add: "plugin add" },
  })),
}));

import { pluginContextFor } from "../../features/plugin-context.js";
import type { FeatureContext } from "../../features/types.js";

describe("pluginContextFor", () => {
  it("routes, sockets, services, logs and disposers go through the feature context", () => {
    const added: Array<() => void> = [];
    const feature = {
      id: "demo",
      manifest: { id: "demo" },
      log: { info: "feature info" },
      http: { router: "feature router" },
      ws: { route: "feature route", upgrade: "feature upgrade" },
      services: { provide: "feature provide" },
      disposables: { add: vi.fn((fn: () => void) => added.push(fn)) },
    } as unknown as FeatureContext;

    const ctx = pluginContextFor(feature) as unknown as Record<
      string,
      Record<string, unknown>
    >;

    expect(ctx.kv.get).toBe("plugin kv");
    expect(ctx.log).toEqual({ info: "feature info", child: "plugin child" });
    expect(ctx.http).toEqual({ router: "feature router", other: "kept" });
    expect(ctx.ws).toEqual({
      route: "feature route",
      upgrade: "feature upgrade",
    });
    expect(ctx.services).toEqual({
      provide: "feature provide",
      get: "plugin get",
    });
    expect(ctx.disposables.add).toBe(feature.disposables.add);

    expect(added).toHaveLength(1);
    added[0]();
    expect(disposePluginHandle).toHaveBeenCalledWith({ handle: true }, "demo", {
      runDeactivate: false,
    });
  });
});
