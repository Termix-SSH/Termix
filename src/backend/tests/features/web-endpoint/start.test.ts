import { describe, expect, it, vi } from "vitest";

const ctx = vi.hoisted(() => ({
  router: null as unknown,
  provided: new Map<string, unknown>(),
  disposers: [] as Array<() => void>,
}));
vi.mock("../../../features/plugin-context.js", () => ({
  pluginContextFor: () => ({
    pluginId: "web-endpoint",
    http: {
      router: (options: unknown) => {
        ctx.router = options;
        return { use: vi.fn(), post: vi.fn() };
      },
    },
    ws: { upgrade: vi.fn() },
    rbac: { require: vi.fn() },
    kv: {},
    registry: {
      provide: (key: string, value: unknown) => ctx.provided.set(key, value),
      revoke: (key: string) => ctx.provided.delete(key),
    },
    disposables: { add: (fn: () => void) => ctx.disposers.push(fn) },
  }),
}));

import { hostImportNormalizer } from "../../../features/web-endpoint/host-import.js";
import { start } from "../../../features/web-endpoint/index.js";

describe("the built-in feature", () => {
  it("opens only the ticket path without a login, and cleans up", () => {
    start({} as never);
    expect(ctx.router).toMatchObject({ public: ["/p/*"] });
    const key = "web-endpoint.hostImportNormalizer";
    expect(ctx.provided.get(key)).toBe(hostImportNormalizer);
    for (const dispose of ctx.disposers) dispose();
    expect(ctx.provided.size).toBe(0);
  });
});
