/**
 * Talking to a Proxmox node: pvesh over the host's own SSH login. Nothing
 * from a request gets into a command before it is checked here.
 */

import type { Client } from "ssh2";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { execCommand, execElevated } from "../../hosts/commands.js";
import { isHostKeyRefusal } from "../shared/host-key-refusal.js";
import { SourceError } from "../../hosts/sources/types.js";

type ExecResult = Awaited<ReturnType<typeof execCommand>>;

/** Runs a pvesh command, through sudo when the SSH user is not root. */
export type PveshRunner = (
  command: string,
  timeoutMs?: number,
) => Promise<ExecResult>;

export type GuestType = "qemu" | "lxc";

export interface Guest {
  vmid: number;
  type: GuestType;
  /** Empty while the node has not said it yet, like right after a restart. */
  name: string;
  node: string;
  status: string;
}

export interface ProxmoxNode {
  name: string;
  ip: string | null;
  /** The node the SSH host itself is. */
  local: boolean;
}

const READ_MS = 25_000;
const NODE_NAME = /^[a-zA-Z0-9._-]{1,64}$/;

export function isSafeNodeName(name: unknown): name is string {
  return typeof name === "string" && NODE_NAME.test(name);
}

export function isGuestId(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0 && Number(value) < 1e9;
}

/** The API path of a guest. Throws on anything that is not a plain one. */
export function guestPath(
  guest: Pick<Guest, "node" | "type" | "vmid">,
): string {
  if (
    !isSafeNodeName(guest.node) ||
    !isGuestId(guest.vmid) ||
    (guest.type !== "qemu" && guest.type !== "lxc")
  ) {
    throw new Error("Not a guest");
  }
  return `/nodes/${guest.node}/${guest.type}/${guest.vmid}`;
}

/**
 * pvesh needs root. Another user goes through sudo, with the host's sudo
 * password when it has one, and else runs it as it is, since the user may
 * have rights in Proxmox itself.
 */
export function createPveshRunner(
  client: Client,
  sudoPassword?: string,
): PveshRunner {
  let isRoot: Promise<boolean> | null = null;
  const checkRoot = () =>
    (isRoot ??= execCommand(client, "id -u", 10_000).then(
      (result) => result.stdout.trim() === "0",
      () => false,
    ));
  return async (command, timeoutMs = READ_MS) => {
    if (await checkRoot()) return execCommand(client, command, timeoutMs);
    const elevated = await (
      sudoPassword
        ? execElevated(client, command, sudoPassword, {
            forceSudo: true,
            timeoutMs,
          })
        : execCommand(client, `sudo -n ${command}`, timeoutMs)
    ).catch(() => null);
    if (elevated?.code === 0) return elevated;
    return execCommand(client, command, timeoutMs);
  };
}

/** Why the SSH connection to the node failed, as far as the user can fix it. */
export function connectError(error: unknown): SourceError {
  const refusedKey = isHostKeyRefusal(
    error instanceof Error ? error.message : String(error),
  );
  return new SourceError(
    `features.proxmox.errors.${refusedKey ? "hostKey" : "connect"}`,
  );
}

/** Runs pvesh on a host as the acting user, with the saved sudo password. */
export async function withPvesh<T>(
  ctx: PluginContext,
  hostId: number,
  fn: (run: PveshRunner) => Promise<T>,
): Promise<T> {
  const host = await ctx.ssh.resolveHost(hostId).catch(() => null);
  const sudoPassword = (host?.sudoPassword as string | undefined) || undefined;
  let connected = false;
  try {
    return await ctx.ssh.withConnection<T, Client>(
      hostId,
      { pool: "proxmox" },
      (client) => {
        connected = true;
        return fn(createPveshRunner(client, sudoPassword));
      },
    );
  } catch (error) {
    if (connected || error instanceof SourceError) throw error;
    ctx.log.warn(
      `Could not connect to Proxmox host ${hostId}: ${error instanceof Error ? error.message : String(error)}`,
    );
    throw connectError(error);
  }
}

/** One `pvesh get`, parsed. */
export async function pveshGet<T>(
  run: PveshRunner,
  path: string,
  timeoutMs = READ_MS,
): Promise<T> {
  const result = await run(`pvesh get ${path} --output-format json`, timeoutMs);
  if (result.code !== 0) {
    throw new SourceError(
      result.code === 127 || /not found/i.test(result.stderr)
        ? "features.proxmox.errors.notProxmox"
        : "features.proxmox.errors.refused",
    );
  }
  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    throw new SourceError("features.proxmox.errors.unreadable");
  }
}

type Row = Record<string, unknown>;

/** The cluster's guests out of `/cluster/resources`, without templates. */
export function parseGuests(resources: unknown): Guest[] {
  if (!Array.isArray(resources)) {
    throw new SourceError("features.proxmox.errors.unreadable");
  }
  return (resources as Row[]).flatMap((row) => {
    const { type, node, vmid } = row;
    if ((type !== "qemu" && type !== "lxc") || row.template) return [];
    const id = Number(vmid);
    if (!isSafeNodeName(node) || !isGuestId(id)) return [];
    return [
      {
        vmid: id,
        type,
        name: typeof row.name === "string" ? row.name : "",
        node,
        status: typeof row.status === "string" ? row.status : "unknown",
      } satisfies Guest,
    ];
  });
}

export async function listGuests(run: PveshRunner): Promise<Guest[]> {
  return parseGuests(await pveshGet(run, "/cluster/resources --type vm"));
}

/** The cluster's name and nodes out of `/cluster/status`. */
export function parseCluster(status: unknown): {
  name: string | null;
  nodes: ProxmoxNode[];
} {
  const rows = Array.isArray(status) ? (status as Row[]) : [];
  const cluster = rows.find((row) => row.type === "cluster");
  return {
    name:
      typeof cluster?.name === "string" && cluster.name ? cluster.name : null,
    nodes: rows.flatMap((row) =>
      row.type === "node" && isSafeNodeName(row.name)
        ? [
            {
              name: row.name,
              ip: typeof row.ip === "string" && row.ip ? row.ip : null,
              local: row.local === 1 || row.local === true,
            },
          ]
        : [],
    ),
  };
}

export const POWER_ACTIONS = ["start", "shutdown", "reboot", "stop"] as const;
export type PowerAction = (typeof POWER_ACTIONS)[number];

export function powerCommand(guest: Guest, action: PowerAction): string {
  if (!POWER_ACTIONS.includes(action)) throw new Error("Not an action");
  return `pvesh create ${guestPath(guest)}/status/${action}`;
}
