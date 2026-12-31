import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { proxmoxSource } from "../../../features/proxmox/source.js";
import type { SourceType } from "../../../hosts/sources/types.js";
import type { HostSourceRecord } from "../../../database/repositories/host-source-repository.js";
import { reconcile } from "../../../hosts/sources/reconcile.js";
import { setUp, USER, type FakeGuest } from "./support.js";

let t: Awaited<ReturnType<typeof setUp>>;
let type: SourceType;
beforeEach(async () => {
  t = await setUp();
  type = proxmoxSource(t.ctx);
});
afterEach(() => t.adapter.close());

const vm = (vmid: number, values: Partial<FakeGuest> = {}): FakeGuest => ({
  vmid,
  type: "qemu",
  name: `vm${vmid}`,
  node: "pve1",
  status: "running",
  ips: [`10.2.0.${vmid}`],
  config: { ostype: "l26" },
  ...values,
});
const ct = (vmid: number, values: Partial<FakeGuest> = {}): FakeGuest =>
  vm(vmid, {
    type: "lxc",
    name: `ct${vmid}`,
    config: { net0: `name=eth0,bridge=vmbr0,ip=10.2.0.${vmid}/24` },
    ...values,
  });

function list(
  config: Record<string, unknown> = {},
  options: { quick?: boolean; known?: string[] } = {},
) {
  return type.list({
    userId: USER,
    config: { hostId: t.node.id, ...config },
    secrets: {},
    quick: options.quick ?? false,
    known: new Set(options.known),
  });
}

const addSource = (values: Partial<HostSourceRecord> = {}) =>
  t.addSource({
    type: "proxmox",
    name: "Proxmox",
    config: JSON.stringify({ hostId: t.node.id }),
    ...values,
  });

/** One whole sync, the way the engine does it. */
async function sync(source: HostSourceRecord) {
  const config = JSON.parse(source.config) as Record<string, unknown>;
  const listing = await list(config);
  await t.store.update(USER, source.id, { scope: listing.scope });
  return reconcile({
    source: {
      ...(await t.store.findForUser(USER, source.id))!,
    },
    config,
    type,
    listing,
    store: t.store,
    onError: (_name, error) => t.errors.push(error),
  });
}

describe("listing", () => {
  it("lists the cluster's guests with their node, without templates", async () => {
    t.cluster.guests = [
      vm(100),
      ct(101, { node: "pve2" }),
      vm(102, { template: 1 }),
      vm(103, { node: "bad;name" }),
    ];
    const listing = await list();
    expect(listing).toMatchObject({ scope: "cluster:lab", label: "lab" });
    expect(listing.machines).toMatchObject([
      {
        id: "qemu:100",
        name: "vm100",
        addresses: ["10.2.0.100"],
        state: "running",
        tags: ["proxmox", "qemu", "pve1", "vm-100"],
        parent: { name: "pve1", hostId: t.node.id },
      },
      {
        id: "lxc:101",
        addresses: ["10.2.0.101"],
        tags: ["proxmox", "lxc", "pve2", "ct-101"],
        parent: { name: "pve2", hostId: null },
      },
    ]);
  });

  it("makes two calls for the pick list, whatever the number of guests", async () => {
    t.cluster.guests = [vm(100), ct(101)];
    const listing = await list({}, { quick: true });
    expect(listing.machines.map((m) => m.addresses)).toEqual([[], []]);
    expect(
      t.cluster.client.commands.filter((c) => c.startsWith("pvesh")),
    ).toHaveLength(2);
  });

  it("knows a Windows VM by its settings, and only asks for a new one", async () => {
    t.cluster.guests = [
      vm(100, { name: "darwin", config: { ostype: "win11" } }),
    ];
    expect((await list()).machines[0].system).toBe("windows");
    t.cluster.client.commands = [];
    expect(
      (await list({}, { known: ["qemu:100"] })).machines[0].system,
    ).toBeUndefined();
    expect(t.cluster.client.commands.join()).not.toContain("/config");
  });

  it("prefers the address ranges in the order given", async () => {
    t.cluster.guests = [
      vm(100, { ips: ["172.17.0.1", "10.9.0.5", "192.168.1.5"] }),
      ct(101, { ips: ["192.168.1.6", "10.2.0.101"] }),
    ];
    const { machines } = await list({ preferredPrefixes: "192.168., 10.9." });
    expect(machines[0].addresses).toEqual([
      "192.168.1.5",
      "10.9.0.5",
      "172.17.0.1",
    ]);
    expect(machines[1].addresses[0]).toBe("192.168.1.6");
  });

  it("asks a running DHCP container, and leaves a stopped one without an address", async () => {
    const dhcp = { net0: "name=eth0,ip=dhcp" };
    t.cluster.guests = [
      ct(101, { config: dhcp, ips: ["10.2.0.9"] }),
      ct(102, { config: dhcp, status: "stopped" }),
      vm(103, { status: "stopped" }),
      vm(104, { ips: undefined }),
    ];
    const { machines } = await list();
    expect(machines.map((m) => m.addresses)).toEqual([
      ["10.2.0.9"],
      [],
      [],
      [],
    ]);
  });

  it("names a standalone node's scope by its sync id", async () => {
    t.cluster.name = null;
    t.cluster.nodes = [t.cluster.nodes[0]];
    t.cluster.guests = [vm(100)];
    expect(await list()).toMatchObject({
      scope: "node:sync-node",
      label: "Proxmox",
    });
  });

  it.each([
    [{ code: 127, stderr: "pvesh: command not found" }, "notProxmox"],
    [{ code: 255, stderr: "permission denied" }, "refused"],
    [{ code: 0, stdout: "not json" }, "unreadable"],
    [{ code: 0, stdout: "{}" }, "unreadable"],
  ])("says why it could not read the guests: %o", async (reply, key) => {
    t.cluster.broken.set("/cluster/resources", reply);
    await expect(list()).rejects.toMatchObject({
      key: `features.proxmox.errors.${key}`,
    });
  });

  it("needs a node the user can reach", async () => {
    await expect(list({ hostId: 999 })).rejects.toMatchObject({
      key: "features.proxmox.errors.noHost",
    });
    await expect(list({ hostId: null })).rejects.toMatchObject({
      key: "features.proxmox.errors.noHost",
    });
    t.access.set(t.node.id, "none");
    await expect(list()).rejects.toMatchObject({
      key: "features.proxmox.errors.noHost",
    });
    t.access.clear();
    t.state.offline = true;
    await expect(list()).rejects.toMatchObject({
      key: "features.proxmox.errors.connect",
    });
  });
});

describe("importing", () => {
  it("makes hosts with the node's jump hosts and Docker by name", async () => {
    await t.fake.edit(t.node.id, { jumpHosts: '[{"hostId":77}]' });
    t.cluster.guests = [vm(100, { name: "docker-01" })];
    await sync(await addSource());
    const host = (await t.fake.byName("docker-01"))!;
    expect(host).toMatchObject({
      ip: "10.2.0.100",
      folder: "lab",
      jumpHosts: '[{"hostId":77}]',
      tags: "proxmox,qemu,pve1,vm-100,docker",
    });
    expect(t.fake.settings.get(host.id)).toMatchObject({
      docker: { enableDocker: true },
      proxmox: {
        proxmoxConfig: {
          source: {
            source: "proxmox",
            sourceHostId: t.node.id,
            sourceSyncId: "sync-node",
            clusterName: "lab",
            node: "pve1",
            vmid: 100,
            type: "qemu",
          },
        },
      },
    });
    expect(t.errors).toEqual([]);
  });

  it("keeps one host through a rename, a new address and a move", async () => {
    t.cluster.guests = [vm(100)];
    const source = await addSource();
    await sync(source);
    const before = (await t.fake.byName("vm100"))!;
    t.cluster.guests = [
      vm(100, { name: "web", node: "pve2", ips: ["10.2.0.7"] }),
    ];
    expect(await sync(source)).toMatchObject({ created: 0, updated: 1 });
    const hosts = await t.fake.all();
    expect(hosts).toHaveLength(2);
    expect(hosts[1]).toMatchObject({
      id: before.id,
      name: "web",
      ip: "10.2.0.7",
      tags: "proxmox,qemu,vm-100,pve2",
    });
    t.fake.api.update.mockClear();
    expect(await sync(source)).toMatchObject({ unchanged: 1 });
    expect(t.fake.api.update).not.toHaveBeenCalled();
  });

  it("keeps the name while Proxmox does not know it", async () => {
    t.cluster.guests = [vm(100)];
    const source = await addSource();
    await sync(source);
    t.cluster.guests = [vm(100, { name: undefined, status: "unknown" })];
    await sync(source);
    expect((await t.fake.all())[1]).toMatchObject({
      name: "vm100",
      ip: "10.2.0.100",
    });
  });

  it("does not import a guest again through another node", async () => {
    t.cluster.guests = [vm(100), ct(101)];
    await sync(await addSource());
    const second = await t.fake.addByHand({ name: "pve2", ip: "10.1.0.2" });
    const result = await sync(
      await addSource({
        name: "Second",
        config: JSON.stringify({ hostId: second.id }),
      }),
    );
    expect(result).toMatchObject({ created: 0, linked: 0 });
    expect(await t.fake.all()).toHaveLength(4);
  });

  it("puts guests under the host of their node, found by address or name", async () => {
    const byName = await t.fake.addByHand({ name: "x", ip: "pve2.lan" });
    t.cluster.guests = [vm(100), vm(101, { node: "pve2" })];
    await sync(await addSource({ placement: "parent" }));
    expect(await t.fake.byName("vm100")).toMatchObject({
      parentHostId: t.node.id,
    });
    expect(await t.fake.byName("vm101")).toMatchObject({
      parentHostId: byName.id,
    });
  });

  it("prefers a node host with Proxmox on, and never an imported guest", async () => {
    await t.fake.addByHand({ name: "old", ip: "10.1.0.2" });
    const proxmox = await t.fake.addByHand({ name: "new", ip: "10.1.0.2" });
    t.fake.settings.set(proxmox.id, { proxmox: { enableProxmox: true } });
    t.cluster.guests = [vm(101, { node: "pve2" })];
    const { machines } = await list({}, { quick: true });
    expect(machines[0].parent?.hostId).toBe(proxmox.id);
  });
});

describe("guests imported by an older release", () => {
  const imported = async (
    link: Record<string, unknown>,
    values: Record<string, unknown> = {},
  ) => {
    const host = await t.fake.addByHand({
      name: "vm100",
      ip: "10.2.0.100",
      folder: "lab",
      tags: "proxmox,qemu,pve1,vm-100",
      ...values,
    });
    t.fake.settings.set(host.id, {
      proxmox: {
        proxmoxConfig: {
          source: {
            source: "proxmox",
            sourceHostId: t.node.id,
            node: "pve1",
            vmid: 100,
            type: "qemu",
            lastSeenAt: "2026-12-01T00:00:00Z",
            ...link,
          },
        },
      },
    });
    return host;
  };

  it.each([
    ["this node", {}],
    [
      "a linked desktop's copy",
      { sourceHostId: 555, sourceSyncId: "sync-node" },
    ],
    ["another node of the cluster", { sourceHostId: 556, clusterName: "lab" }],
  ])("finds the host by %s", async (_name, link) => {
    const host = await imported(link);
    t.cluster.guests = [vm(100, { name: "renamed", ips: ["10.2.0.50"] })];
    const result = await sync(await addSource());
    expect(result).toMatchObject({ created: 0, linked: 1 });
    expect(await t.fake.all()).toHaveLength(2);
    // It had the old name in Proxmox or by hand, so the name stays.
    expect((await t.fake.all())[1]).toMatchObject({
      id: host.id,
      name: "vm100",
      ip: "10.2.0.50",
    });
  });

  it("does not take a guest of another cluster", async () => {
    await imported({ sourceHostId: 556, clusterName: "other" });
    t.cluster.guests = [vm(100, { ips: ["10.2.0.50"] })];
    expect(await sync(await addSource())).toMatchObject({ created: 1 });
  });

  it("only follows the address of a host the user made", async () => {
    const host = await imported(
      { linked: true },
      { name: "Mine", folder: "Work", tags: "a" },
    );
    t.cluster.guests = [vm(100, { ips: ["10.2.0.50"] })];
    await sync(await addSource({ onGone: "delete" }));
    expect((await t.fake.all())[1]).toMatchObject({
      name: "Mine",
      folder: "Work",
      ip: "10.2.0.50",
    });
    t.cluster.guests = [vm(999, { ips: [] })];
    await sync(await addSource({ onGone: "delete" }));
    expect((await t.fake.all()).map((h) => h.id)).toContain(host.id);
  });
});

it("turns the Guests tool on for the node, if the user may edit it", async () => {
  t.fake.settings.clear();
  await type.added!({ hostId: t.node.id });
  expect(t.fake.settings.get(t.node.id)?.proxmox).toEqual({
    enableProxmox: true,
  });
  t.fake.settings.clear();
  t.access.set(t.node.id, "connect");
  await type.added!({ hostId: t.node.id });
  expect(t.fake.settings.size).toBe(0);
});
