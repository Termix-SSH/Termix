import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HostSourceRecord } from "../../../database/repositories/host-source-repository.js";
import { reconcile } from "../../../hosts/sources/reconcile.js";
import { setUp, USER } from "./support.js";

const mocks = vi.hoisted(() => ({ linked: false }));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => mocks.linked,
}));

const { adoptOldSources, guestLogin, sourceFromNode } =
  await import("../../../features/proxmox/adopt.js");
const { proxmoxSource } = await import("../../../features/proxmox/source.js");

let t: Awaited<ReturnType<typeof setUp>>;
beforeEach(async () => {
  mocks.linked = false;
  t = await setUp();
  await t.adapter.exec(`
    INSERT INTO ssh_credentials (id, user_id, name, auth_type, username)
    VALUES (7, 'user-1', 'Guests', 'password', 'root');
  `);
});
afterEach(() => t.adapter.close());

const adopt = () =>
  adoptOldSources(
    t.ctx,
    t.store,
    async (id) => (id === 7 ? { id: 7 } : null) as never,
  );

function configure(hostId: number, proxmoxConfig: Record<string, unknown>) {
  t.fake.settings.set(hostId, {
    proxmox: { enableProxmox: true, proxmoxConfig },
  });
}

async function guest(
  vmid: number,
  link: Record<string, unknown> = {},
  values: Record<string, unknown> = {},
) {
  const host = await t.fake.addByHand({
    name: `vm${vmid}`,
    ip: `10.2.0.${vmid}`,
    folder: "lab",
    tags: `proxmox,qemu,pve1,vm-${vmid}`,
    ...values,
  });
  t.fake.settings.set(host.id, {
    proxmox: {
      proxmoxConfig: {
        source: {
          source: "proxmox",
          sourceHostId: t.node.id,
          sourceSyncId: "sync-node",
          clusterName: "lab",
          node: "pve1",
          vmid,
          type: "qemu",
          ...link,
        },
      },
    },
  });
  return host;
}

async function sync(source: HostSourceRecord) {
  const type = proxmoxSource(t.ctx);
  const config = JSON.parse(source.config) as Record<string, unknown>;
  const listing = await type.list({
    userId: USER,
    config,
    secrets: {},
    quick: false,
    known: new Set(),
  });
  await t.store.update(USER, source.id, { scope: listing.scope });
  return reconcile({
    source: (await t.store.findForUser(USER, source.id))!,
    config,
    type,
    listing,
    store: t.store,
    onError: (_name, error) => t.errors.push(error),
  });
}

describe("nodes set up in 26.12", () => {
  it("become a source with the same settings, and nothing is imported twice", async () => {
    configure(t.node.id, {
      autoSyncEnabled: true,
      syncIntervalMinutes: 30,
      defaultAuthType: "credential",
      defaultCredentialId: 7,
      preferredPrefixes: "10.2.",
      groupByNode: false,
      folderName: "",
    });
    const kept = await guest(100);
    await guest(101, {}, { name: "Mine", folder: "Work" });
    await adopt();

    const [source] = await t.store.listByUser(USER);
    expect(source).toMatchObject({
      type: "proxmox",
      name: "Proxmox",
      authType: "credential",
      credentialId: 7,
      folder: null,
      placement: "folder",
      keepInSync: true,
      intervalMinutes: 30,
      onGone: "tag",
      scope: "cluster:lab",
    });
    expect(JSON.parse(source.config)).toEqual({
      hostId: t.node.id,
      preferredPrefixes: "10.2.",
    });
    // Counted before the first sync.
    expect(await t.store.listLinks([source.id])).toHaveLength(2);

    // vm100 was renamed and moved, vm101 is the same, vm102 is new.
    t.cluster.guests = [
      {
        vmid: 100,
        type: "qemu",
        name: "vm100",
        node: "pve2",
        status: "running",
        ips: ["10.2.0.60"],
      },
      {
        vmid: 101,
        type: "qemu",
        name: "vm101",
        node: "pve1",
        status: "running",
        ips: ["10.2.0.101"],
      },
      {
        vmid: 102,
        type: "qemu",
        name: "vm102",
        node: "pve1",
        status: "running",
        ips: ["10.2.0.102"],
      },
    ];
    expect(await sync(source)).toMatchObject({ created: 1, linked: 0 });
    const hosts = await t.fake.all();
    expect(hosts.map((host) => host.name)).toEqual([
      "Proxmox",
      "vm100",
      "Mine",
      "vm102",
    ]);
    expect(hosts[1]).toMatchObject({ id: kept.id, ip: "10.2.0.60" });
    expect(hosts[2]).toMatchObject({ folder: "Work", ip: "10.2.0.101" });
    expect(t.errors).toEqual([]);

    // The adopted guest follows from here on.
    t.cluster.guests[0].name = "web";
    await sync(source);
    expect((await t.fake.all())[1].name).toBe("web");
    expect(await t.fake.all()).toHaveLength(4);
  });

  it("does not duplicate across two nodes of a cluster, whichever syncs first", async () => {
    configure(t.node.id, { autoSyncEnabled: true });
    const second = await t.fake.addByHand({ name: "pve2", ip: "10.1.0.2" });
    configure(second.id, { autoSyncEnabled: true });
    // From before the cluster name was kept, so only the address tells.
    await guest(100, { clusterName: undefined });
    await adopt();
    const sources = await t.store.listByUser(USER);
    expect(sources.map((source) => source.name)).toEqual(["Proxmox", "pve2"]);
    t.cluster.guests = [
      {
        vmid: 100,
        type: "qemu",
        name: "vm100",
        node: "pve1",
        status: "running",
        ips: ["10.2.0.100"],
      },
    ];
    await sync(sources[1]);
    await sync(sources[0]);
    expect(await t.fake.all()).toHaveLength(3);
  });

  it("leaves nodes alone that never imported anything", async () => {
    await adopt();
    expect(await t.store.listByUser(USER)).toEqual([]);
  });

  it("runs once, so a removed source stays removed", async () => {
    configure(t.node.id, { autoSyncEnabled: true });
    await adopt();
    const [source] = await t.store.listByUser(USER);
    await t.store.delete(USER, source.id);
    await adopt();
    expect(await t.store.listByUser(USER)).toEqual([]);
  });

  it("does not add a second source after a start that broke off", async () => {
    configure(t.node.id, { autoSyncEnabled: true });
    await t.addSource({
      type: "proxmox",
      config: JSON.stringify({ hostId: t.node.id }),
    });
    await adopt();
    expect(await t.store.listByUser(USER)).toHaveLength(1);
  });

  it("waits on a linked desktop, whose server has the sources", async () => {
    mocks.linked = true;
    configure(t.node.id, { autoSyncEnabled: true });
    await adopt();
    expect(await t.store.listByUser(USER)).toEqual([]);
    mocks.linked = false;
    await adopt();
    expect(await t.store.listByUser(USER)).toHaveLength(1);
  });

  it("asks for the login when the credential is gone", async () => {
    configure(t.node.id, { autoSyncEnabled: true, defaultCredentialId: 99 });
    await adopt();
    expect((await t.store.listByUser(USER))[0]).toMatchObject({
      authType: "none",
      credentialId: null,
    });
  });
});

describe("the login of new guests", () => {
  it.each(["password", "key", "credential", ""])(
    "is the credential when there is one (%s)",
    (defaultAuthType) => {
      const login = (id: unknown, node: number | null) =>
        guestLogin({ defaultAuthType, defaultCredentialId: id }, node);
      expect(login(7, 3)).toEqual({ authType: "credential", credentialId: 7 });
      expect(login(null, 3)).toEqual({
        authType: "credential",
        credentialId: 3,
      });
      expect(login(null, null)).toEqual({
        authType: "none",
        credentialId: null,
      });
    },
  );

  it.each(["none", "agent", "opkssh", "tailscale", "vault"])(
    "keeps a type without a secret (%s)",
    (defaultAuthType) => {
      expect(
        guestLogin({ defaultAuthType, defaultCredentialId: 7 }, 3),
      ).toEqual({ authType: defaultAuthType, credentialId: null });
    },
  );
});

it("maps folders, the interval and what happens to missing guests", () => {
  const node = { id: 1, name: null, ip: "10.1.0.1", credentialId: null };
  expect(sourceFromNode(node, {})).toMatchObject({
    name: "10.1.0.1",
    placement: "folder",
    intervalMinutes: 15,
    keepInSync: false,
    onGone: "tag",
  });
  expect(
    sourceFromNode(node, {
      groupByNode: true,
      nestUnderNode: true,
      syncIntervalMinutes: 1,
      markMissingGuests: false,
      folderName: " Lab ",
    }),
  ).toMatchObject({
    placement: "parent",
    intervalMinutes: 5,
    onGone: "keep",
    folder: "Lab",
  });
  expect(sourceFromNode(node, { groupByNode: true }).placement).toBe("group");
});
