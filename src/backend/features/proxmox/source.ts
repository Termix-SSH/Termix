/** Proxmox as a host source: a node lists every guest of its cluster. */

import type {
  PluginContext,
  PluginHostRecord,
} from "../../plugins/sdk/backend.js";
import type {
  ListInput,
  SourceMachine,
  SourceMachines,
  SourceType,
} from "../../hosts/sources/types.js";
import { SourceError } from "../../hosts/sources/types.js";
import { containerAddresses, isWindows, vmAddresses } from "./addresses.js";
import {
  asObject,
  claimOf,
  guestLinkOf,
  guestTags,
  machineId,
  type GuestLink,
  type ProxmoxPlace,
} from "./guest-link.js";
import {
  parseCluster,
  parseGuests,
  pveshGet,
  withPvesh,
  type Guest,
  type ProxmoxNode,
  type PveshRunner,
} from "./pvesh.js";

/** pvesh is heavy, and a small node chokes on many at once. */
const AT_ONCE = 2;

function hostIdOf(config: Record<string, unknown>): number {
  const id = Number(config.hostId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new SourceError("features.proxmox.errors.noHost");
  }
  return id;
}

function prefixesOf(config: Record<string, unknown>): string[] {
  return String(config.preferredPrefixes ?? "")
    .split(",")
    .map((prefix) => prefix.trim())
    .filter(Boolean);
}

/**
 * The scope both nodes of a cluster share. A node that is not in one has a
 * scope of its own.
 */
export function scopeOf(
  clusterName: string | null,
  node: Pick<PluginHostRecord, "id" | "syncId">,
) {
  return clusterName
    ? `cluster:${clusterName}`
    : `node:${node.syncId ?? node.id}`;
}

function clusterOf(scope: string | null): string | null {
  return scope?.startsWith("cluster:") ? scope.slice(8) : null;
}

const key = (value: string | null | undefined) =>
  (value ?? "").trim().toLowerCase();

/**
 * The host of each node by its name. The Proxmox host is its own node. Any
 * other one is the host at the node's address or name, and with more than
 * one of those the one with Proxmox turned on, then the oldest. An imported
 * guest is never a node.
 */
export function findNodeHosts(
  nodes: ProxmoxNode[],
  hosts: PluginHostRecord[],
  sourceHostId: number,
): Map<string, number> {
  const found = new Map<string, number>();
  const candidates = hosts
    .filter((host) => !guestLinkOf(host.pluginSettings.proxmoxConfig))
    .sort(
      (a, b) =>
        Number(b.pluginSettings.enableProxmox === true) -
          Number(a.pluginSettings.enableProxmox === true) || a.id - b.id,
    );
  for (const node of nodes) {
    const name = key(node.name);
    const match = node.local
      ? hosts.find((host) => host.id === sourceHostId)
      : candidates.find((host) => {
          const address = key(host.ip);
          return (
            address !== "" &&
            (address === key(node.ip) ||
              address === name ||
              address.startsWith(`${name}.`))
          );
        });
    if (match) found.set(node.name, match.id);
  }
  return found;
}

async function readAddresses(
  run: PveshRunner,
  guest: Guest,
  prefixes: string[],
  known: boolean,
): Promise<Pick<SourceMachine, "addresses" | "system">> {
  if (guest.type === "lxc") {
    return {
      addresses: await containerAddresses(run, guest, prefixes),
      system: "linux",
    };
  }
  const addresses = await vmAddresses(run, guest, prefixes);
  // Only a new host is made for its system.
  return addresses.length > 0 && !known
    ? { addresses, system: (await isWindows(run, guest)) ? "windows" : null }
    : { addresses };
}

/** Runs `work` on every item, a few at a time. */
async function eachOf<T>(
  items: T[],
  input: Pick<ListInput, "signal" | "onProgress">,
  work: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < items.length) {
      input.signal?.throwIfAborted();
      const index = next++;
      await work(items[index], index);
      input.onProgress?.(++done, items.length);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

async function list(
  ctx: PluginContext,
  input: ListInput,
  onNode: (node: Pick<PluginHostRecord, "id" | "syncId">) => void,
): Promise<SourceMachines> {
  const hostId = hostIdOf(input.config);
  const access = await ctx.hosts.checkAccess(hostId, "connect");
  const seen = access.hasAccess ? await ctx.hosts.get(hostId) : null;
  if (!seen) throw new SourceError("features.proxmox.errors.noHost");
  const owned = await ctx.hosts.listOwned();
  // A shared node has no sync id or jump hosts this user could use.
  const node = owned.find((host) => host.id === hostId) ?? {
    ...seen,
    syncId: null,
    jumpHosts: [],
  };
  onNode(node);
  const prefixes = prefixesOf(input.config);

  return withPvesh(ctx, hostId, async (run) => {
    const guests = parseGuests(await pveshGet(run, "/cluster/resources"));
    const cluster = parseCluster(await pveshGet(run, "/cluster/status"));
    const nodeHosts = findNodeHosts(cluster.nodes, owned, hostId);
    const machines = guests.map((guest): SourceMachine => {
      const docker = guest.name.toLowerCase().includes("docker");
      return {
        id: machineId(guest),
        name: guest.name,
        addresses: [],
        state: guest.status,
        tags: [...guestTags(guest), ...(docker ? ["docker"] : [])],
        parent: {
          name: guest.node,
          hostId: nodeHosts.get(guest.node) ?? null,
        },
        create: {
          // A guest behind the node's jump host is behind it too.
          ...(node.jumpHosts.length > 0 ? { jumpHosts: node.jumpHosts } : {}),
          ...(docker
            ? { pluginSettings: { docker: { enableDocker: true } } }
            : {}),
        },
      };
    });
    if (!input.quick) {
      await eachOf(guests, input, async (guest, index) => {
        Object.assign(
          machines[index],
          await readAddresses(
            run,
            guest,
            prefixes,
            input.known.has(machines[index].id),
          ),
        );
      });
    }
    return {
      machines,
      scope: scopeOf(cluster.name, node),
      label: cluster.name ?? node.name ?? node.ip,
    };
  });
}

export function proxmoxSource(ctx: PluginContext): SourceType {
  // A guest imported on a linked desktop knows its node by the sync id only.
  const syncIds = new Map<number, string | null>();
  return {
    id: "proxmox",
    featureId: "proxmox",
    nameKey: "features.proxmox.source.name",
    parentLabelKey: "features.proxmox.source.node",
    goneTag: "proxmox-missing",
    hosts: ctx.hosts,
    fields: [
      {
        key: "hostId",
        kind: "host",
        labelKey: "features.proxmox.source.host.label",
        hintKey: "features.proxmox.source.host.hint",
        required: true,
      },
      {
        key: "preferredPrefixes",
        kind: "text",
        labelKey: "features.proxmox.source.prefixes.label",
        hintKey: "features.proxmox.source.prefixes.hint",
        placeholder: "192.168.1., 10.0.",
        advanced: true,
      },
    ],
    list: (input) =>
      list(ctx, input, (node) => syncIds.set(node.id, node.syncId)),
    // The node gets its Guests tool along with the source.
    async added(config) {
      const hostId = hostIdOf(config);
      const { hasAccess } = await ctx.hosts.checkAccess(hostId, "edit");
      if (hasAccess) {
        await ctx.settings.setHost(hostId, "enableProxmox", true);
      }
    },
    claim(host, { config, scope }) {
      const hostId = Number(config.hostId);
      const place: ProxmoxPlace = {
        hostId,
        syncId: syncIds.get(hostId) ?? null,
        clusterName: clusterOf(scope),
      };
      return claimOf(host, place);
    },
    hostSettings(machine, { current, config, scope, linked }) {
      const [type, vmid] = machine.id.split(":");
      const old = guestLinkOf(current.proxmoxConfig);
      const source: GuestLink = {
        source: "proxmox",
        sourceHostId: Number(config.hostId),
        sourceSyncId: syncIds.get(Number(config.hostId)) ?? null,
        clusterName: clusterOf(scope),
        node: machine.parent?.name ?? old?.node ?? "",
        vmid: Number(vmid),
        type: type as GuestLink["type"],
        ...(linked ? { linked: true } : {}),
      };
      return {
        proxmoxConfig: { ...asObject(current.proxmoxConfig), source },
      };
    },
  };
}
