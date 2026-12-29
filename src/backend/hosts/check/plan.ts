/** What a connection check looks at for a saved host, and what the person may see of it. */

import type { CheckProtocol, CheckTarget } from "../../../types/host-check.js";
import type { ProxyNode } from "../../../types/index.js";
import { createCurrentHostResolutionRepository } from "../../database/repositories/factory.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { sshPortOf } from "../defaults/core-columns.js";
import { parseSharedSource } from "../host-normalizers.js";
import { loadHostPluginSettings } from "../host-plugin-settings.js";
import type { JumpHop } from "../jump-chain-pool.js";
import { getJumpHostSocks5Config } from "../jump-host-proxy.js";
import { parseSshOptions, type HostIpFamily } from "../ssh-options.js";

export interface CheckPort {
  protocol: CheckProtocol;
  port: number;
}

/** One machine to look at. */
export interface CheckStop {
  target: CheckTarget;
  /** The name or address as saved. */
  host: string;
  family?: HostIpFamily;
  /** Whether the person may see its address. */
  visible: boolean;
  ports: CheckPort[];
}

export interface CheckPlan {
  /** The host's first protocol, for connect policies. */
  protocol: CheckProtocol;
  hidden: boolean;
  knock: boolean;
  /** The host has nothing a check knows how to reach. */
  noPorts: boolean;
  /** The first jump host is gone. */
  jumpMissing: boolean;
  /** Dialed from here, in the order a connection meets them. */
  direct: CheckStop[];
  /** Set when the host is behind jump hosts. */
  behind: { jumpHosts: JumpHop[]; ownerId: string; stop: CheckStop } | null;
}

type HostRow = NonNullable<
  Awaited<
    ReturnType<
      ReturnType<typeof createCurrentHostResolutionRepository>["findHostById"]
    >
  >
>;

const REMOTE = [
  ["rdp", "enableRdp", "rdpPort", 3389],
  ["vnc", "enableVnc", "vncPort", 5900],
  ["ard", "enableArd", "ardPort", 5900],
  ["telnet", "enableTelnet", "telnetPort", 23],
] as const;

async function portsOf(row: HostRow): Promise<CheckPort[]> {
  const settings = await loadHostPluginSettings([row.id]);
  const desktop = settings.get(row.id)?.["remote-desktop"] ?? {};
  const ports: CheckPort[] = row.enableSsh
    ? [{ protocol: "ssh", port: Number(sshPortOf(row)) || 22 }]
    : [];
  for (const [protocol, enabled, port, usual] of REMOTE) {
    if (desktop[enabled] !== true) continue;
    ports.push({ protocol, port: Number(desktop[port]) || usual });
  }
  return ports;
}

function listOf<T>(value: unknown): T[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** The proxy a connection to the host dials first, null without one. */
function proxyStop(row: HostRow, visible: boolean): CheckStop | null {
  const config = getJumpHostSocks5Config({
    useSocks5: row.useSocks5,
    socks5Host: row.socks5Host,
    socks5Port: row.socks5Port,
    socks5ProxyChain: row.socks5ProxyChain,
  });
  if (!config) return null;
  const first = config.socks5ProxyChain?.[0] as ProxyNode | undefined;
  const host = first?.host ?? config.socks5Host;
  if (!host) return null;
  const port = Number(first ? first.port : config.socks5Port) || 1080;
  return {
    target: "proxy",
    host,
    visible,
    ports: [{ protocol: "proxy", port }],
  };
}

async function readRow(hostId: number): Promise<HostRow | null> {
  const repository = createCurrentHostResolutionRepository();
  const ownerId = await repository.findHostOwnerId(hostId);
  return ownerId ? repository.findHostById(hostId, ownerId) : null;
}

/** Someone who may only connect does not get to see where the host is. */
async function maySee(userId: string, row: HostRow): Promise<boolean> {
  const access = await PermissionManager.getInstance().canAccessHost(
    userId,
    row.id,
    "view",
  );
  if (!access.hasAccess) return false;
  // A copy from the linked server is a row of their own on this desktop.
  const shared = parseSharedSource(row.sharedSource);
  return !shared || (shared.permissionLevel ?? "connect") !== "connect";
}

function stopOf(
  target: CheckTarget,
  row: HostRow,
  visible: boolean,
  ports: CheckPort[],
): CheckStop {
  return {
    target,
    host: row.ip,
    family: parseSshOptions(row.sshOptions).ipFamily,
    visible,
    ports,
  };
}

/** Null when the host is gone. The route has checked that the person may connect. */
export async function planCheck(
  userId: string,
  hostId: number,
): Promise<CheckPlan | null> {
  const row = await readRow(hostId);
  if (!row) return null;
  const visible = await maySee(userId, row);
  const ports = await portsOf(row);
  const plan: CheckPlan = {
    protocol: ports[0]?.protocol ?? "ssh",
    hidden: !visible,
    knock: listOf(row.portKnockSequence).length > 0,
    noPorts: ports.length === 0,
    jumpMissing: false,
    direct: [],
    behind: null,
  };
  if (plan.noPorts) return plan;

  const jumpHosts = listOf<JumpHop>(row.jumpHosts);
  if (jumpHosts.length) {
    const jump = await readRow(Number(jumpHosts[0].hostId));
    if (!jump) return { ...plan, jumpMissing: true };
    const seen = visible && (await maySee(userId, jump));
    const port = Number(sshPortOf(jump)) || 22;
    plan.direct.push(
      proxyStop(jump, seen) ??
        stopOf("jump", jump, seen, [{ protocol: "ssh", port }]),
    );
    plan.behind = {
      jumpHosts,
      ownerId: row.userId,
      stop: stopOf("host", row, visible, ports),
    };
    return plan;
  }

  // Only SSH goes through the proxy.
  const proxy = row.enableSsh ? proxyStop(row, visible) : null;
  if (proxy) plan.direct.push(proxy);
  const here = proxy ? ports.filter((p) => p.protocol !== "ssh") : ports;
  if (here.length) plan.direct.push(stopOf("host", row, visible, here));
  return plan;
}
