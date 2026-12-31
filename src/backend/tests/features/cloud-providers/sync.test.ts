import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostSourceRecord } from "../../../database/repositories/host-source-repository.js";
import type { SourceType } from "../../../hosts/sources/types.js";
import { setUp, USER } from "../../hosts/sources/support.js";
import { fakeFetch, json, KEYS, provider, status } from "./fake-cloud.js";

const mocks = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("../../../crypto/user-keys.js", () => {
  const key = Buffer.alloc(32, 7);
  return {
    UserKeyManager: {
      getInstance: () => ({ getUserDEK: () => key, tryGetUserDEK: () => key }),
    },
  };
});
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostSourceRepository: () => mocks.store,
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ hasPermission: async () => true }),
  },
}));
vi.mock("../../../notify/core-notify.js", () => ({ sendCoreAlert: vi.fn() }));

const { DataCrypto } = await import("../../../crypto/data-crypto.js");
DataCrypto.initialize();
const { registerSourceType } =
  await import("../../../hosts/sources/registry.js");
const { syncSource } = await import("../../../hosts/sources/run.js");
const { cloudSource, machineId } =
  await import("../../../features/cloud-providers/source.js");

interface Server {
  id: number;
  name: string;
  status?: string;
  ip?: string | null;
  privateIp?: string;
  labels?: Record<string, string>;
}

let t: Awaited<ReturnType<typeof setUp>>;
let servers: Server[];
let broken: (() => Response) | null;
let type: SourceType;
let unregister: () => void;

const fetch = fakeFetch(() =>
  broken
    ? broken()
    : json({
        servers: servers.map((server) => ({
          id: server.id,
          name: server.name,
          status: server.status ?? "running",
          public_net: { ipv4: server.ip ? { ip: server.ip } : null },
          private_net: server.privateIp ? [{ ip: server.privateIp }] : [],
          location: { name: "fsn1" },
          labels: server.labels,
        })),
      }),
);

beforeEach(async () => {
  t = await setUp("cloud-providers");
  mocks.store = t.store;
  broken = null;
  servers = [
    { id: 1, name: "web", ip: "5.5.5.1", privateIp: "10.0.0.2" },
    { id: 2, name: "db", privateIp: "10.0.0.3" },
  ];
  type = cloudSource({ fetch, hosts: t.fake.hosts }, provider("hetzner"));
  unregister = registerSourceType(type);
});
afterEach(async () => {
  unregister();
  await t.adapter.close();
});

const addSource = (values: Partial<HostSourceRecord> = {}) =>
  t.addSource({
    type: "hetzner",
    name: "Hetzner",
    config: '{"address":"public-first"}',
    secrets: JSON.stringify(KEYS.hetzner),
    ...values,
  });
const sync = async (source: HostSourceRecord) =>
  syncSource((await t.store.findForUser(USER, source.id))!);

describe("a cloud account that is kept in sync", () => {
  it("adds its machines as hosts", async () => {
    const source = await addSource();
    expect(await sync(source)).toMatchObject({ created: 2, failed: 0 });
    expect(await t.fake.byName("web")).toMatchObject({
      ip: "5.5.5.1",
      port: 22,
      username: "root",
      authType: "none",
      folder: "Hetzner",
      tags: "cloud:hetzner,cloud:fsn1",
    });
    expect(await t.fake.byName("db")).toMatchObject({ ip: "10.0.0.3" });
    expect(await sync(source)).toMatchObject({ created: 0, unchanged: 2 });
  });

  it("follows a rename and a new address, and adds a new machine", async () => {
    const source = await addSource();
    await sync(source);
    const before = await t.fake.byName("web");
    servers = [
      { id: 1, name: "web-1", ip: "5.5.5.9" },
      servers[1],
      { id: 3, name: "new", ip: "5.5.5.3" },
    ];
    expect(await sync(source)).toMatchObject({ created: 1, updated: 1 });
    expect(await t.fake.byName("web-1")).toMatchObject({
      id: before!.id,
      ip: "5.5.5.9",
    });
    expect(await t.fake.all()).toHaveLength(3);
  });

  it("keeps the address of a machine that is off", async () => {
    const source = await addSource();
    await sync(source);
    servers[0] = { ...servers[0], ip: null, status: "off" };
    await sync(source);
    expect(await t.fake.byName("web")).toMatchObject({ ip: "5.5.5.1" });
    // On again without a public address: the private one is right.
    servers[0].status = "running";
    await sync(source);
    expect(await t.fake.byName("web")).toMatchObject({ ip: "10.0.0.2" });
  });

  it.each([
    ["keep", 2, "cloud:hetzner,cloud:fsn1"],
    ["tag", 2, "cloud:hetzner,cloud:fsn1,cloud:missing"],
    ["delete", 1, undefined],
  ] as const)("does %s with one that is gone", async (onGone, left, tags) => {
    const source = await addSource({ onGone });
    await sync(source);
    servers = [servers[0]];
    await sync(source);
    expect(await t.fake.all()).toHaveLength(left);
    expect((await t.fake.byName("db"))?.tags).toBe(tags);
    // The tag goes when the machine is back.
    if (onGone !== "tag") return;
    servers.push({ id: 2, name: "db", privateIp: "10.0.0.3" });
    await sync(source);
    expect((await t.fake.byName("db"))?.tags).toBe("cloud:hetzner,cloud:fsn1");
  });

  it.each([
    ["an error", () => status(500)],
    ["a refused key", () => status(401)],
    ["an answer without a list", () => json({})],
    ["an answer that is not JSON", () => new Response("<html>")],
    [
      "a second page that fails",
      () =>
        fetch.calls.at(-1)!.url.endsWith("page=1")
          ? json({ servers: [], meta: { pagination: { next_page: 2 } } })
          : status(502),
    ],
  ])("touches no host after %s", async (_name, answer) => {
    const source = await addSource({ onGone: "delete" });
    await sync(source);
    const before = await t.fake.all();
    broken = answer;
    await expect(sync(source)).rejects.toMatchObject({ name: "SourceError" });
    expect(await t.fake.all()).toEqual(before);
    expect(await t.store.findForUser(USER, source.id)).toMatchObject({
      lastStatus: "error",
      failCount: 1,
    });
  });

  it("deletes nothing when the account suddenly has no machines", async () => {
    const source = await addSource({ onGone: "delete" });
    await sync(source);
    servers = [];
    expect(await sync(source)).toMatchObject({ deleted: 0, gone: 2 });
    expect(await t.fake.all()).toHaveLength(2);
  });

  it("gives a machine one host when two keys see the same account", async () => {
    await sync(await addSource());
    await sync(await addSource({ name: "Second key" }));
    expect(await t.fake.all()).toHaveLength(2);
  });
});

describe("what a machine becomes", () => {
  const list = async (
    config: Record<string, unknown> = {},
    known: string[] = [],
  ) =>
    (
      await type.list({
        userId: USER,
        config,
        secrets: KEYS.hetzner,
        quick: true,
        known: new Set(known),
      })
    ).machines;

  it("has the one address that was asked for", async () => {
    const addresses = async (address: string) =>
      (await list({ address })).map((machine) => machine.addresses);
    expect(await addresses("public")).toEqual([["5.5.5.1"], []]);
    expect(await addresses("private")).toEqual([["10.0.0.2"], ["10.0.0.3"]]);
    expect(await addresses("public-first")).toEqual([
      ["5.5.5.1"],
      ["10.0.0.3"],
    ]);
  });

  it("logs in as the name in its tag", async () => {
    servers = [
      { id: 1, name: "web", labels: { "termix-user": "deploy" } },
      { id: 2, name: "db", status: "initializing" },
    ];
    expect(await list()).toEqual([
      expect.objectContaining({
        username: "deploy",
        state: "running",
        parent: { name: "fsn1" },
      }),
      expect.objectContaining({ username: null, state: null }),
    ]);
  });

  it("uses the cloud's own login name when nothing else says so", async () => {
    unregister();
    const aws = cloudSource({ fetch, hosts: t.fake.hosts }, provider("aws"));
    expect(aws.defaultUsername).toBe("ec2-user");
    unregister = registerSourceType({ ...type, defaultUsername: "ec2-user" });
    await sync(await addSource());
    expect(await t.fake.byName("web")).toMatchObject({ username: "ec2-user" });
  });

  it("has an id that fits, also when Azure's does not", () => {
    expect(machineId("us-east-1/i-1")).toBe("us-east-1/i-1");
    const long = `/subscriptions/${"x".repeat(300)}`;
    expect(machineId(long)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(machineId(long)).toBe(machineId(long));
  });
});
