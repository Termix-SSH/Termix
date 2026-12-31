import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  origins: new Map<number, unknown>(),
  dns: 0,
}));

vi.mock("../../logging/logger.js", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { pluginLogger: log, sshLogger: log, logger: log, authLogger: log };
});
vi.mock("../../plugins/permissions.js", () => ({
  assertCapability: async () => {},
  hasCapability: async () => true,
  hasCachedCapability: () => true,
  warmPluginGrants: () => {},
}));
vi.mock("../../plugins/actor.js", async () => ({
  ...(await import("../fixtures/actor.js")).fakeActor(() => "user-1"),
  getActorSessionId: () => undefined,
}));
vi.mock("../../hosts/host-resolver.js", () => ({
  resolveHostById: async () => null,
  resolveHostBySyncId: async () => null,
  resolveHostOrigin: async (hostId: number) => h.origins.get(hostId) ?? null,
}));
vi.mock("../../hosts/ssh-dns.js", () => ({
  stripIpv6Brackets: (ip: string) => ip,
  resolveHostForSshConnect: async (ip: string) => {
    h.dns += 1;
    return { addresses: [ip] };
  },
}));

const { createPluginSsh } = await import("../../plugins/ctx-ssh-auth.js");
const { DisposableBag } = await import("../../plugins/disposables.js");
const { provideSshTransport, clearSshTransports } =
  await import("../../hosts/connect/transport-providers.js");

function pluginSsh() {
  return createPluginSsh({
    manifest: {
      id: "fixture",
      name: "Fixture",
      version: "1.0.0",
      capabilities: ["ssh:connect", "credentials:use", "credentials:read"],
    } as never,
    bag: new DisposableBag("fixture"),
    audit: vi.fn(async () => {}),
  });
}

// What the relay through a linked server claims: synced hosts set to
// connect from the server.
function relay() {
  const open = vi.fn(async () => new PassThrough());
  provideSshTransport("sync", {
    claims: (_id, host) =>
      !!host?.syncId && host.connectionOrigin === "remote" && !host.localOnly,
    open,
  });
  return open;
}

// A host the way File Manager builds it: no syncId, no connection origin.
const pluginBuilt = {
  id: 9,
  ip: "only-the-server-resolves-this.internal",
  port: 22,
  username: "root",
  authType: "password",
  password: "typed",
};

beforeEach(() => {
  clearSshTransports();
  h.origins.clear();
  h.dns = 0;
});

describe("plugin hosts and Connection Origin = Server (#1946)", () => {
  it("routes a plugin-built host through the relay, never direct", async () => {
    h.origins.set(9, {
      userId: "user-1",
      syncId: "sync-9",
      connectionOrigin: "remote",
      localOnly: false,
    });
    const open = relay();
    const config: Record<string, unknown> = {
      host: pluginBuilt.ip,
      port: 22,
    };
    const opened = await pluginSsh().openTransport(
      { ...pluginBuilt } as never,
      config as never,
      {},
    );
    expect(opened.via).toBe("provided");
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0]).toMatchObject({ syncId: "sync-9" });
    expect(h.dns).toBe(0);
  });

  it("stays direct for a host set to connect from this device", async () => {
    h.origins.set(9, {
      userId: "user-1",
      syncId: "sync-9",
      connectionOrigin: "local",
      localOnly: false,
    });
    const open = relay();
    const opened = await pluginSsh().openTransport(
      { ...pluginBuilt } as never,
      { host: pluginBuilt.ip, port: 22 } as never,
      { resolveDns: false },
    );
    expect(opened.via).toBe("direct");
    expect(open).not.toHaveBeenCalled();
  });

  it("fills nothing for a host the user may not connect to", async () => {
    const open = relay();
    const opened = await pluginSsh().openTransport(
      { ...pluginBuilt } as never,
      { host: pluginBuilt.ip, port: 22 } as never,
      { resolveDns: false },
    );
    expect(opened.via).toBe("direct");
    expect(open).not.toHaveBeenCalled();
  });
});
