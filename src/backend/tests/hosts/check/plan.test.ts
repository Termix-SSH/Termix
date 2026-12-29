import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rows: new Map<number, Record<string, unknown>>(),
  view: new Set<number>(),
  desktop: {} as Record<string, unknown>,
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostResolutionRepository: () => ({
    findHostOwnerId: async (id: number) => mocks.rows.get(id)?.userId ?? null,
    findHostById: async (id: number) => mocks.rows.get(id) ?? null,
  }),
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async (_user: string, id: number, level: string) => ({
        hasAccess: level === "connect" || mocks.view.has(id),
      }),
    }),
  },
}));
vi.mock("../../../hosts/host-plugin-settings.js", () => ({
  loadHostPluginSettings: async (ids: number[]) =>
    new Map(ids.map((id) => [id, { "remote-desktop": mocks.desktop }])),
}));

const { planCheck } = await import("../../../hosts/check/plan.js");

const save = (id: number, over: Record<string, unknown> = {}) => {
  mocks.rows.set(id, {
    id,
    userId: "owner",
    ip: `host${id}.lan`,
    port: 22,
    connectionType: "ssh",
    enableSsh: true,
    username: "root",
    password: "hunter2",
    ...over,
  });
  mocks.view.add(id);
};
const proxy = { useSocks5: true, socks5Host: "proxy.lan", socks5Port: 1081 };

beforeEach(() => {
  mocks.rows.clear();
  mocks.view.clear();
  mocks.desktop = {};
});

describe("what a check looks at", () => {
  it("takes every enabled port, with the usual one when none is saved", async () => {
    save(1, { port: 2222 });
    mocks.desktop = {
      enableRdp: true,
      rdpPort: 3390,
      enableVnc: false,
      vncPort: 5901,
      enableTelnet: true,
    };
    const plan = await planCheck("owner", 1);
    expect(plan!.direct).toMatchObject([
      {
        target: "host",
        host: "host1.lan",
        visible: true,
        ports: [
          { protocol: "ssh", port: 2222 },
          { protocol: "rdp", port: 3390 },
          { protocol: "telnet", port: 23 },
        ],
      },
    ]);
    expect(JSON.stringify(plan)).not.toMatch(/hunter2|root/);
  });

  it("has nothing to do without a port, and is null for a host that is gone", async () => {
    save(1, { enableSsh: false });
    expect(await planCheck("owner", 1)).toMatchObject({
      noPorts: true,
      direct: [],
    });
    expect(await planCheck("owner", 9)).toBeNull();
  });

  it("hides the address from someone who may only connect", async () => {
    save(1);
    mocks.view.clear();
    const plan = await planCheck("bob", 1);
    expect(plan).toMatchObject({ hidden: true, direct: [{ visible: false }] });
  });

  it.each([
    ["connect", true],
    [undefined, true],
    ["view", false],
  ])("reads a synced copy shared as %s", async (permissionLevel, hidden) => {
    save(1, { sharedSource: JSON.stringify({ permissionLevel }) });
    expect((await planCheck("owner", 1))!.hidden).toBe(hidden);
  });

  it("sends only SSH through the proxy", async () => {
    save(1, proxy);
    mocks.desktop = { enableRdp: true };
    expect((await planCheck("owner", 1))!.direct).toMatchObject([
      { target: "proxy", host: "proxy.lan", ports: [{ port: 1081 }] },
      { target: "host", ports: [{ protocol: "rdp", port: 3389 }] },
    ]);
  });

  it("dials the first proxy of a chain", async () => {
    save(1, {
      useSocks5: true,
      socks5ProxyChain: JSON.stringify([
        { host: "first.lan", port: 1, type: 5 },
        { host: "second.lan", port: 2, type: 5 },
      ]),
    });
    expect((await planCheck("owner", 1))!.direct[0].host).toBe("first.lan");
  });

  it("looks at the first jump host and leaves the host behind it", async () => {
    save(1, { jumpHosts: JSON.stringify([{ hostId: 2 }, { hostId: 3 }]) });
    save(2, { port: 2200 });
    expect(await planCheck("owner", 1)).toMatchObject({
      direct: [{ target: "jump", host: "host2.lan", ports: [{ port: 2200 }] }],
      behind: {
        ownerId: "owner",
        jumpHosts: [{ hostId: 2 }, { hostId: 3 }],
        stop: { target: "host", host: "host1.lan" },
      },
    });
  });

  it("looks at the jump host's own proxy first", async () => {
    save(1, { jumpHosts: JSON.stringify([{ hostId: 2 }]) });
    save(2, proxy);
    expect((await planCheck("owner", 1))!.direct).toMatchObject([
      { target: "proxy", host: "proxy.lan" },
    ]);
  });

  it("hides a jump host the person may not view", async () => {
    save(1, { jumpHosts: JSON.stringify([{ hostId: 2 }]) });
    save(2);
    mocks.view.delete(2);
    expect(await planCheck("bob", 1)).toMatchObject({
      hidden: false,
      direct: [{ target: "jump", visible: false }],
      behind: { stop: { visible: true } },
    });
  });

  it("notices a jump host that is gone, and a port knock", async () => {
    save(1, {
      jumpHosts: JSON.stringify([{ hostId: 2 }]),
      portKnockSequence: JSON.stringify([{ port: 7000 }]),
    });
    expect(await planCheck("owner", 1)).toMatchObject({
      jumpMissing: true,
      knock: true,
    });
  });
});
