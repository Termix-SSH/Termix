import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeContext, HOST, MAC, RELAY } from "./support.js";

const mocks = vi.hoisted(() => ({
  linked: false,
  configs: [] as { scopeId: string; value: unknown }[],
  gone: new Set<number>(),
}));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => mocks.linked,
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentPluginSettingsRepository: () => ({
    listByKey: async () => mocks.configs,
  }),
  createCurrentHostResolutionRepository: () => ({
    findHostOwnerId: async (id: number) =>
      mocks.gone.has(id) ? null : "user-1",
    listStatusTargets: async ({ hostIds }: { hostIds: number[] }) =>
      hostIds.map((id) => ({ id, syncId: `sync-${id}` })),
  }),
}));

const { hostImportNormalizer, mergeOldSettings, mergeOldValues } =
  await import("../../../features/wake-on-lan/adopt.js");

const OTHER = "aa:bb:cc:dd:ee:ff";
const device = {
  hostId: HOST,
  lanIp: "10.0.0.5",
  netmask: "255.255.255.0",
  wakeFrom: null,
  wakePort: 9,
};
const desktop = {
  "wol-send-packet": true,
  "wol-mac-addr": "AA-BB-CC-DD-EE-FF",
  "wol-broadcast-addr": "10.0.0.255",
  "wol-udp-port": "7",
  "wol-wait-time": "30",
};

describe("one set of values out of two", () => {
  it("takes the remote desktop ones when there are no others", () => {
    expect(mergeOldValues({}, desktop, null, null)).toEqual({
      macAddress: OTHER,
      broadcastAddress: "10.0.0.255",
      wakeOnConnect: true,
      port: 7,
    });
  });

  it("keeps the plugin's MAC address and adds what it had no field for", () => {
    expect(
      mergeOldValues(
        { macAddress: MAC },
        { ...desktop, "wol-broadcast-addr": "" },
        { ...device, wakePort: 40000 },
        "sync-9",
      ),
    ).toEqual({
      broadcastAddress: "10.0.0.255",
      wakeThrough: "sync-9",
      wakeOnConnect: true,
      port: 40000,
    });
  });

  it("writes nothing without a MAC address or anything to add", () => {
    expect(
      mergeOldValues({}, { "wol-send-packet": true }, device, null),
    ).toEqual({});
    expect(mergeOldValues({ macAddress: MAC }, {}, null, null)).toEqual({});
  });
});

describe("a server coming from 26.12", () => {
  let t: ReturnType<typeof fakeContext>;
  beforeEach(() => {
    t = fakeContext();
    mocks.linked = false;
    mocks.gone.clear();
    mocks.configs = [
      // Saved as an object and as text, in different versions.
      { scopeId: "6", value: desktop },
      { scopeId: "7", value: JSON.stringify(JSON.stringify(desktop)) },
      { scopeId: "8", value: "not json" },
      { scopeId: "10", value: desktop },
    ];
    mocks.gone.add(10);
    t.state.device = { ...device, wakeFrom: RELAY };
  });

  it("carries both kinds of saved values over, once", async () => {
    await mergeOldSettings(t.ctx);
    expect(t.settings.get(HOST)).toEqual({
      macAddress: MAC,
      broadcastAddress: "10.0.0.255",
      wakeThrough: `sync-${RELAY}`,
    });
    for (const id of [6, 7]) {
      expect(t.settings.get(id)).toMatchObject({
        macAddress: OTHER,
        wakeOnConnect: true,
      });
    }
    expect(t.settings.has(8)).toBe(false);
    expect(t.settings.has(10)).toBe(false);

    t.settings.set(6, { macAddress: "" });
    await mergeOldSettings(t.ctx);
    expect(t.settings.get(6)).toEqual({ macAddress: "" });
  });

  it("leaves a linked desktop to its server", async () => {
    mocks.linked = true;
    await mergeOldSettings(t.ctx);
    expect(t.settings.has(6)).toBe(false);
    mocks.linked = false;
    await mergeOldSettings(t.ctx);
    expect(t.settings.has(6)).toBe(true);
  });
});

describe("importing hosts", () => {
  it("reads a 26.12 export", () => {
    expect(
      hostImportNormalizer({
        pluginSettings: { "remote-desktop": { guacamoleConfig: desktop } },
      }),
    ).toMatchObject({ macAddress: OTHER, wakeOnConnect: true });
    expect(hostImportNormalizer({ guacamoleConfig: desktop })).toMatchObject({
      macAddress: OTHER,
    });
  });

  it("reads a MAC address saved on the host itself", () => {
    expect(hostImportNormalizer({ macAddress: MAC.toUpperCase() })).toEqual({
      macAddress: MAC,
    });
  });

  it("leaves newer exports and hosts without one alone", () => {
    expect(
      hostImportNormalizer({
        guacamoleConfig: desktop,
        pluginSettings: {
          "wake-on-lan": { macAddress: MAC, wakeOnConnect: false },
        },
      }),
    ).toBeNull();
    expect(hostImportNormalizer({ name: "web" })).toBeNull();
  });
});
