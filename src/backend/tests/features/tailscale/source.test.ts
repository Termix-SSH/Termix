import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginHostRecord } from "../../../plugins/sdk/backend.js";
import { reconcile } from "../../../hosts/sources/reconcile.js";
import type { SourceType } from "../../../hosts/sources/types.js";
import {
  headscaleSource,
  tailscaleSource,
} from "../../../features/tailscale/source.js";
import { fakeFetch, json, status } from "../cloud-providers/fake-cloud.js";
import { setUp, USER } from "../../hosts/sources/support.js";

let t: Awaited<ReturnType<typeof setUp>>;
let answer: () => Response;
let admin: boolean;
let allowed: string;
const fetch = fakeFetch(() => answer());
let ctx: Parameters<typeof tailscaleSource>[0];

beforeEach(async () => {
  t = await setUp("tailscale");
  fetch.calls.length = 0;
  admin = false;
  allowed = "";
  ctx = {
    fetch,
    hosts: t.fake.hosts,
    rbac: { hasFor: vi.fn(async () => admin) },
    settings: { get: async () => allowed },
  } as unknown as typeof ctx;
});
afterEach(() => t.adapter.close());

const device = (id: string, values: Record<string, unknown> = {}) => ({
  nodeId: id,
  name: `${id}.tail1.ts.net`,
  addresses: [`fd7a::${id.slice(1)}`, `100.64.0.${id.slice(1)}`],
  os: "linux",
  connectedToControl: true,
  authorized: true,
  ...values,
});
const answers = (...devices: object[]) => {
  answer = () => json({ devices });
};
const list = (type: SourceType, config: Record<string, unknown> = {}) =>
  type.list({
    userId: USER,
    config,
    secrets: { apiKey: "hidden" },
    quick: false,
    known: new Set(),
  });

async function sync(
  source: Awaited<ReturnType<typeof t.addSource>>,
  options: {
    picks?: string[];
    config?: Record<string, unknown>;
    credentialUsername?: string;
  } = {},
) {
  const type = tailscaleSource(ctx);
  const config = options.config ?? {};
  const listing = await list(type, config);
  const scope = listing.scope ?? null;
  await t.store.update(USER, source.id, { scope });
  const result = await reconcile({
    source: { ...source, scope },
    config,
    type,
    listing,
    store: t.store,
    picks: options.picks && new Set(options.picks),
    credentialUsername: options.credentialUsername,
    onError: (_name, error) => t.errors.push(error),
  });
  expect(t.errors).toEqual([]);
  return result;
}
const add = (values = {}) => t.addSource({ type: "tailscale", ...values });

describe("a device as a machine", () => {
  it("has its Tailscale address first, then its name", async () => {
    answers(device("n1", { tags: ["tag:prod"], sshEnabled: true }));
    const { machines, scope } = await list(tailscaleSource(ctx));
    expect(scope).toBe("tailscale");
    expect(machines).toEqual([
      {
        id: "n1",
        name: "n1",
        addresses: ["100.64.0.1", "fd7a::1", "n1.tail1.ts.net"],
        system: "linux",
        state: "online",
        tags: ["tailscale", "linux", "prod"],
        login: "tailscale",
      },
    ]);
  });

  it("can use the MagicDNS name, and leave Tailscale SSH alone", async () => {
    answers(device("n1", { sshEnabled: true }));
    const { machines } = await list(tailscaleSource(ctx), {
      address: "name",
      ssh: "off",
    });
    expect(machines[0].addresses[0]).toBe("n1.tail1.ts.net");
    expect(machines[0].login).toBeUndefined();
  });

  it.each([
    [{ os: "iOS" }, true],
    [{ os: "android" }, true],
    [{ os: "tvOS" }, true],
    [{ authorized: false }, true],
    [{ os: "macOS" }, undefined],
    [{ os: "windows" }, undefined],
  ])("%o is optional: %s", async (values, optional) => {
    answers(device("n1", values));
    const { machines } = await list(tailscaleSource(ctx));
    expect(machines[0].optional).toBe(optional);
  });
});

describe("sync", () => {
  it("adds devices with their login, and phones only when picked", async () => {
    answers(
      device("n1", { sshEnabled: true }),
      device("n2"),
      device("n3", { os: "windows" }),
      device("n4", { os: "iOS" }),
    );
    const source = await add({ username: "ops" });
    expect(await sync(source)).toMatchObject({ created: 3, notAdded: 0 });
    expect(await t.fake.byName("n1")).toMatchObject({
      ip: "100.64.0.1",
      authType: "tailscale",
      username: "ops",
    });
    expect(await t.fake.byName("n2")).toMatchObject({ authType: "none" });
    expect(await t.fake.byName("n3")).toMatchObject({
      connectionType: "rdp",
      authType: "password",
    });
    expect(await t.fake.byName("n4")).toBeUndefined();
    expect(await sync(source, { picks: ["n4"] })).toMatchObject({ created: 1 });
    expect(await sync(source)).toMatchObject({ created: 0, unchanged: 4 });
  });

  it("uses the credential's name for a Tailscale SSH login, else root", async () => {
    answers(device("n1", { sshEnabled: true }));
    await sync(await add(), { credentialUsername: "luke" });
    expect(await t.fake.byName("n1")).toMatchObject({
      username: "luke",
      credentialId: null,
    });
    answers(device("n1"), device("n2", { sshEnabled: true }));
    await sync(await add({ name: "Two" }));
    expect((await t.fake.byName("n2"))?.username).toBe("root");
  });

  it("keeps an offline device and follows a rename and a new address", async () => {
    answers(device("n1"));
    const source = await add({ onGone: "delete" });
    await sync(source);
    const [host] = await t.fake.all();
    answers(
      device("n1", {
        name: "web.tail1.ts.net",
        addresses: ["100.64.0.9"],
        connectedToControl: false,
        lastSeen: "2020-01-01T00:00:00Z",
      }),
    );
    expect(await sync(source)).toMatchObject({ updated: 1, gone: 0 });
    expect(await t.fake.all()).toEqual([
      expect.objectContaining({ id: host.id, name: "web", ip: "100.64.0.9" }),
    ]);
  });

  it("tags a device that was removed from the tailnet", async () => {
    answers(device("n1"), device("n2"));
    const source = await add({ onGone: "tag" });
    await sync(source);
    answers(device("n1"));
    expect(await sync(source)).toMatchObject({ gone: 1 });
    expect((await t.fake.byName("n2"))?.tags).toContain("tailscale-missing");
  });

  it("removes nothing when the key expired", async () => {
    answers(device("n1"));
    const source = await add({ onGone: "delete" });
    await sync(source);
    answer = () => status(401);
    await expect(sync(source)).rejects.toMatchObject({
      key: "features.tailscale.errors.keyRefused",
    });
    expect(await t.fake.all()).toHaveLength(1);
  });

  it("links the hosts the 26.12 list added, and keeps them the user's", async () => {
    const mine = { authType: "tailscale", username: "me", folder: "Home" };
    const ip = await t.fake.addByHand({ ...mine, name: "A", ip: "100.64.0.1" });
    const name = await t.fake.addByHand({
      ...mine,
      name: "B",
      ip: "N2.tail1.ts.net",
    });
    await t.fake.addByHand({ name: "Other", ip: "10.0.0.1" });
    answers(device("n1"), device("n2"), device("n3"));
    // Not kept in sync: only what is a host already is followed.
    const source = await add({ keepInSync: false });
    expect(await sync(source)).toMatchObject({
      created: 0,
      linked: 2,
      notAdded: 1,
    });
    const links = await t.store.listLinks([source.id]);
    expect(links.map((link) => link.hostId)).toEqual([ip.id, name.id]);
    expect((await t.fake.all())[0]).toMatchObject({
      name: "A",
      folder: "Home",
      username: "me",
      authType: "tailscale",
      ip: "100.64.0.1",
    });
    expect(await t.fake.all()).toHaveLength(3);
  });

  it("leaves another login at the same address to the address match", () => {
    const type = tailscaleSource(ctx);
    const host = { authType: "key", ip: "100.64.0.1" } as PluginHostRecord;
    expect(
      type.claim!(host, { config: {}, scope: null, machines: [] }),
    ).toBeNull();
  });
});

describe("Headscale", () => {
  const config = { url: "http://10.0.0.5:8080/" };
  beforeEach(() => {
    answer = () =>
      json({ nodes: [{ id: "1", name: "a", ipAddresses: ["100.64.0.1"] }] });
  });

  it("keeps each server's nodes apart", async () => {
    const { machines, scope } = await list(headscaleSource(ctx), config);
    expect(scope).toBe("http://10.0.0.5:8080/");
    expect(machines).toEqual([
      {
        id: "1",
        name: "a",
        addresses: ["100.64.0.1"],
        system: null,
        state: "offline",
        tags: ["headscale"],
      },
    ]);
  });

  it.each([
    [false, "", []],
    [false, "10.0.0.5, hs.lan", ["10.0.0.5", "hs.lan"]],
    [true, "", ["10.0.0.5"]],
  ])(
    "admin %s with the list %j may reach %j",
    async (isAdmin, setting, hosts) => {
      admin = isAdmin;
      allowed = setting;
      await list(headscaleSource(ctx), config);
      expect(fetch.calls[0].init.allowPrivateHosts).toEqual(hosts);
      expect(ctx.rbac.hasFor).toHaveBeenCalledWith(
        USER,
        "admin.plugins.manage",
      );
    },
  );

  it("sends the key nowhere when the address is wrong", async () => {
    await expect(
      list(headscaleSource(ctx), { url: "hs.lan" }),
    ).rejects.toMatchObject({ key: "features.tailscale.errors.badAddress" });
    expect(fetch.calls).toEqual([]);
  });
});
