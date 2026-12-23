import { describe, expect, it, vi } from "vitest";

const ctx = {
  router: null as unknown,
  provided: new Map<string, unknown>(),
};
const feature = {
  id: "web-endpoint",
  http: {
    router: (options: unknown) => {
      ctx.router = options;
      return { use: vi.fn(), post: vi.fn() };
    },
  },
  ws: { upgrade: vi.fn() },
  rbac: { require: vi.fn() },
  kv: {},
  disposables: { add: vi.fn() },
  registry: {
    provide: (key: string, value: unknown) => ctx.provided.set(key, value),
  },
};

import { hostImportNormalizer } from "../../../features/web-endpoint/host-import.js";
import { start } from "../../../features/web-endpoint/index.js";

describe("the built-in feature", () => {
  it("opens only the ticket path without a login", () => {
    start(feature as never);
    expect(ctx.router).toMatchObject({ public: ["/p/*"] });
    const key = "web-endpoint.hostImportNormalizer";
    expect(ctx.provided.get(key)).toBe(hostImportNormalizer);
  });
});
