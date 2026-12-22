/** A fake Proxmox cluster behind an SSH client, and the ctx around it. */

import { vi } from "vitest";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { FakeClient, type FakeStream } from "../docker/fake-ssh.js";
import { setUp as setUpSources, USER } from "../../hosts/sources/support.js";

export { USER };

export interface FakeGuest {
  vmid: number;
  type: "qemu" | "lxc";
  name?: string;
  node: string;
  status: string;
  template?: number;
  /** What the agent or the container's interfaces say. */
  ips?: string[];
  config?: Record<string, string>;
}

export class FakeCluster {
  name: string | null = "lab";
  nodes = [
    { name: "pve1", ip: "10.1.0.1", local: 1 },
    { name: "pve2", ip: "10.1.0.2", local: 0 },
  ];
  guests: FakeGuest[] = [];
  /** Answers instead of the cluster, by a part of the command. */
  broken = new Map<
    string,
    { stdout?: string; stderr?: string; code: number }
  >();
  uid = "0";
  power: string[] = [];
  /** How many more reads of the guest list still give the old state. */
  listLag = 0;
  client = new FakeClient([[/./, (stream) => this.answer(stream)]]);

  private pending: (() => void) | null = null;

  private get(path: string): unknown {
    if (path === "/cluster/status") {
      return [
        ...(this.name ? [{ type: "cluster", name: this.name }] : []),
        ...this.nodes.map((node) => ({ type: "node", ...node })),
      ];
    }
    if (path.startsWith("/cluster/resources")) {
      if (this.pending && this.listLag-- <= 0) {
        this.pending();
        this.pending = null;
      }
      return [
        ...(path.includes("--type")
          ? []
          : [{ type: "storage", storage: "local", node: "pve1" }]),
        ...this.guests.map(({ ips, config, ...row }) => {
          void ips;
          void config;
          return row;
        }),
      ];
    }
    const [, node, type, id, rest] =
      path.match(/^\/nodes\/([^/]+)\/(qemu|lxc)\/(\d+)\/(.+)$/) ?? [];
    const guest = this.guests.find(
      (g) => String(g.vmid) === id && g.type === type && g.node === node,
    );
    if (!guest) return undefined;
    if (rest === "config") return guest.config ?? {};
    if (!guest.ips) return undefined;
    if (rest === "interfaces") {
      return [
        { name: "lo", inet: "127.0.0.1/8" },
        ...guest.ips.map((ip) => ({ name: "eth0", inet: `${ip}/24` })),
      ];
    }
    return {
      result: [
        {
          name: "eth0",
          "ip-addresses": [
            { "ip-address-type": "ipv6", "ip-address": "fe80::1" },
            ...guest.ips.map((ip) => ({
              "ip-address-type": "ipv4",
              "ip-address": ip,
            })),
          ],
        },
      ],
    };
  }

  private answer(stream: FakeStream) {
    const command = this.client.commands.at(-1)!;
    for (const [part, reply] of this.broken) {
      if (command.includes(part)) {
        stream.finish(reply.stdout ?? "", reply.code, reply.stderr ?? "");
        return;
      }
    }
    if (command === "id -u") return stream.finish(this.uid);
    if (command.startsWith("printf")) {
      return stream.finish(`${this.uid} pve1 no`);
    }
    if (command.startsWith("pvesh create")) {
      this.power.push(command);
      const [, id, action] = command.match(/(\d+)\/status\/(\w+)$/) ?? [];
      const guest = this.guests.find((g) => String(g.vmid) === id);
      if (guest && action !== "reboot") {
        this.pending = () => {
          guest.status = action === "start" ? "running" : "stopped";
        };
      }
      return stream.finish("UPID:pve1:x");
    }
    const path = command.match(/^pvesh get (.+) --output-format json$/)?.[1];
    // A console stays open.
    if (!path) return;
    const data = this.get(path);
    if (data === undefined) stream.finish("", 255, "no such thing");
    else stream.finish(JSON.stringify(data));
  }
}

export async function setUp() {
  const t = await setUpSources("proxmox");
  const cluster = new FakeCluster();
  const kv = new Map<string, unknown>();
  const access = new Map<number, "connect" | "edit" | "none">();
  const dispose = vi.fn();
  const record = vi.fn(async () => {});
  const state = {
    sudoPassword: undefined as string | undefined,
    offline: false,
  };
  const ctx = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    currentActor: () => USER,
    asUser: async (_user: string, fn: () => unknown) => fn(),
    kv: {
      get: async (key: string) => kv.get(key) ?? null,
      set: async (key: string, value: unknown) => void kv.set(key, value),
    },
    audit: { record },
    rbac: {
      hasFor: async () => true,
      require: () => (_req: unknown, _res: unknown, next: () => void) => next(),
    },
    disposables: { add: vi.fn() },
    settings: {
      setHost: vi.fn(async (id: number, key: string, value: unknown) => {
        const all = t.fake.settings.get(id) ?? {};
        all.proxmox = { ...all.proxmox, [key]: value };
        t.fake.settings.set(id, all);
      }),
      listHostValues: async (key: string) =>
        [...t.fake.settings].flatMap(([hostId, all]) =>
          all.proxmox && key in all.proxmox
            ? [{ hostId, userId: USER, value: all.proxmox[key] }]
            : [],
        ),
    },
    hosts: {
      ...t.fake.api,
      get: async (id: number) =>
        (await t.fake.all()).find((host) => host.id === id) ?? null,
      checkAccess: async (id: number, level: string) => {
        const has = access.get(id) ?? "edit";
        return { hasAccess: has === "edit" || has === level };
      },
    },
    ssh: {
      resolveHost: async (id: number) => ({
        id,
        sudoPassword: state.sudoPassword,
      }),
      connect: async () => {
        if (state.offline) throw new Error("connect ECONNREFUSED 10.1.0.1");
        return { client: cluster.client, dispose };
      },
      withConnection: async (
        _host: number,
        _options: object,
        fn: (client: unknown) => unknown,
      ) => {
        if (state.offline) throw new Error("connect ECONNREFUSED 10.1.0.1");
        return fn(cluster.client);
      },
    },
  };
  const node = await t.fake.addByHand({
    name: "Proxmox",
    ip: "10.1.0.1",
    syncId: "sync-node",
  });
  t.fake.settings.set(node.id, { proxmox: { enableProxmox: true } });
  return {
    ...t,
    cluster,
    node,
    access,
    state,
    dispose,
    record,
    ctx: ctx as unknown as PluginContext,
  };
}
