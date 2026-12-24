/** A service handle offers the provider's own methods and nothing else. */

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../logging/logger.js", () => ({
  pluginLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

const { clearServiceRegistry, createServiceHandle, provideService } =
  await import("../../plugins/service-registry.js");

const SERVICE = "testplugin.greet";
type Loose = Record<string, (...args: unknown[]) => unknown>;

function handle(implementation: Record<string, unknown>) {
  provideService({
    service: SERVICE,
    version: "1.0.0",
    permission: "testplugin.greet.use",
    pluginId: "provider-plugin",
    pluginName: "Provider Plugin",
    implementation,
  });
  return createServiceHandle<Loose>(SERVICE, "consumer-plugin", {
    resolveUserId: () => "user-1",
    hasPermission: async () => true,
    audit: async () => {},
  });
}

describe("GHSA-rvwf-cgm6-x4vf", () => {
  afterEach(() => clearServiceRegistry());

  it.each(Object.getOwnPropertyNames(Object.prototype))(
    "does not offer %s",
    (name) => {
      const service = handle({ hello: () => "hi" });
      expect(service[name]).toBeUndefined();
      expect(name in service).toBe(false);
    },
  );

  it("keeps methods of a class and a method with such a name", async () => {
    class Greeter {
      hello() {
        return "hi";
      }
    }
    const fromClass = handle(new Greeter() as never);
    expect(await fromClass.hello()).toBe("hi");
    expect(fromClass.constructor).toBeUndefined();

    const own = handle({ toString: () => "mine" });
    expect(await own.toString()).toBe("mine");
  });
});
