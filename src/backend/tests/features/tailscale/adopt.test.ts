import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeatureContext } from "../../../features/types.js";
import { setUp, USER } from "../../hosts/sources/support.js";

const mocks = vi.hoisted(() => ({
  linked: false,
  users: [] as object[],
  rows: new Map<string, { value: string | null; encrypted: boolean }>(),
}));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => mocks.linked,
}));
vi.mock("../../../crypto/user-keys.js", () => {
  const key = Buffer.alloc(32, 7);
  return {
    UserKeyManager: {
      getInstance: () => ({ getUserDEK: () => key, tryGetUserDEK: () => key }),
    },
  };
});
vi.mock("../../../crypto/system-secret-crypto.js", () => ({
  decryptSystemSecret: async (value: string) => value.replace("sealed:", ""),
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostSourceRepository: () => null,
  createCurrentUserRepository: () => ({ listAll: async () => mocks.users }),
  createCurrentPluginSettingsRepository: () => ({
    get: async (_id: string, _scope: string, _scopeId: null, key: string) =>
      mocks.rows.get(key) ?? null,
    delete: async (_id: string, _scope: string, _scopeId: null, key: string) =>
      mocks.rows.delete(key),
  }),
}));

const { DataCrypto } = await import("../../../crypto/data-crypto.js");
DataCrypto.initialize();
const { adoptDeviceList, oldSettings } =
  await import("../../../features/tailscale/adopt.js");

let t: Awaited<ReturnType<typeof setUp>>;
let ctx: FeatureContext;
let acting: string;
const log = { info: vi.fn(), warn: vi.fn() };

const save = (values: Record<string, unknown>) => {
  for (const [key, value] of Object.entries(values)) {
    const secret = key === "apiKey";
    mocks.rows.set(key, {
      value: JSON.stringify(secret ? `sealed:${value}` : value),
      encrypted: secret,
    });
  }
};
const adopt = () => adoptDeviceList(ctx, oldSettings(), t.store);
const sources = (user = USER) => t.store.listByUser(user);

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.linked = false;
  mocks.rows.clear();
  mocks.users = [
    { id: "user-2", isAdmin: false },
    { id: USER, isAdmin: true },
  ];
  t = await setUp("tailscale");
  ctx = {
    log,
    asUser: async (user: string, run: () => unknown) => {
      acting = user;
      return run();
    },
    hosts: {
      listOwned: async () => (acting === USER ? t.fake.hosts.listOwned() : []),
    },
  } as unknown as FeatureContext;
});
afterEach(() => t.adapter.close());

describe("the device list of 26.12", () => {
  it("becomes one source with the key sealed, and its rows go", async () => {
    save({ provider: "tailscale", apiKey: "tskey-api-hidden", apiBaseUrl: "" });
    save({ alertOffline: true });
    await adopt();
    const [source] = await sources();
    expect(source).toMatchObject({
      type: "tailscale",
      name: "Tailscale",
      authType: "none",
      keepInSync: false,
      onGone: "keep",
    });
    expect(source.config + source.secrets).not.toContain("hidden");
    expect(t.store.openSecrets(source)).toEqual({ apiKey: "tskey-api-hidden" });
    expect(mocks.rows.size).toBe(0);
    await adopt();
    expect(await sources()).toHaveLength(1);
  });

  it("keeps the address of a Headscale server", async () => {
    save({
      provider: "headscale",
      apiKey: "hidden",
      apiBaseUrl: "http://10.0.0.5:8080/",
    });
    await adopt();
    const [source] = await sources();
    expect(source).toMatchObject({ type: "headscale", authType: "tailscale" });
    expect(JSON.parse(source.config).url).toBe("http://10.0.0.5:8080");
  });

  it.each([
    [{ provider: "headscale", apiKey: "hidden" }],
    [{ apiKey: "hidden", apiBaseUrl: "https://proxy.example/api/v2" }],
  ])("never sends the key to another server: %o", async (old) => {
    save(old);
    await adopt();
    expect(await sources()).toEqual([]);
    expect(mocks.rows.has("apiKey")).toBe(true);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain("hidden");
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("goes to the admin who has Tailscale hosts", async () => {
    mocks.users = [
      { id: "user-2", isAdmin: true },
      { id: USER, isAdmin: true },
    ];
    save({ apiKey: "hidden" });
    await t.fake.addByHand({ authType: "tailscale", ip: "100.64.0.1" });
    await adopt();
    expect(await sources()).toHaveLength(1);
    expect(await sources("user-2")).toEqual([]);
  });

  it("goes to the first admin when nobody has one", async () => {
    mocks.users = [
      { id: "user-2", isAdmin: true },
      { id: USER, isAdmin: true, disabledAt: "2026-01-01" },
    ];
    save({ apiKey: "hidden" });
    await adopt();
    expect(await sources("user-2")).toHaveLength(1);
  });

  it("is not doubled after a start that stopped halfway", async () => {
    save({ apiKey: "hidden" });
    await t.addSource({ type: "tailscale", name: "Mine" });
    const old = oldSettings();
    await expect(
      adoptDeviceList(
        ctx,
        { ...old, clear: () => Promise.reject(new Error("disk full")) },
        t.store,
      ),
    ).rejects.toThrow("disk full");
    await adopt();
    expect((await sources()).map(({ name }) => name)).toEqual([
      "Mine",
      "Tailscale",
    ]);
  });

  it.each([
    ["no key was saved", () => save({ provider: "headscale" })],
    [
      "the key was cleared",
      () => {
        mocks.rows.set("apiKey", { value: null, encrypted: false });
      },
    ],
    [
      "the desktop is linked",
      () => {
        save({ apiKey: "hidden" });
        mocks.linked = true;
      },
    ],
    [
      "there is no admin yet",
      () => {
        save({ apiKey: "hidden" });
        mocks.users = [];
      },
    ],
  ])("stays as it is when %s", async (_why, arrange) => {
    arrange();
    const before = mocks.rows.size;
    await adopt();
    expect(await sources()).toEqual([]);
    expect(mocks.rows.size).toBe(before);
  });
});
