import axios from "axios";
import type { PluginHostRecord, TermixApp } from "@/app-api";

export const PLUGIN_ID = "proxmox";

export type ConsoleKind = "screen" | "shell" | "serial";
export const consoleTabType = (kind: ConsoleKind) =>
  kind === "screen" ? "proxmox-screen" : "proxmox-console";

export type PowerAction = "start" | "shutdown" | "reboot" | "stop";

/** A VM or container, with the host it is in Termix. */
export interface GuestRow {
  vmid: number;
  type: "qemu" | "lxc";
  name: string;
  node: string;
  status: string;
  hostId: number | null;
  hostName: string | null;
}

type ProxmoxApp = Pick<TermixApp, "api" | "t">;
let app: ProxmoxApp | null = null;

/** Set in activate, cleared when the feature stops. */
export function setProxmoxApp(next: ProxmoxApp | null): void {
  app = next;
}

function running(): ProxmoxApp {
  if (!app) throw new Error("Proxmox is not active");
  return app;
}

/** The guests of the whole cluster, and which node this host is. */
export async function getGuests(
  hostId: number,
): Promise<{ items: GuestRow[]; node: string | null }> {
  return (
    await running().api.get<{ items: GuestRow[]; node: string | null }>(
      `/guests/${hostId}/tree`,
    )
  ).data;
}

/** Starts the job; the bottom bar follows it. */
export async function runPower(
  hostId: number,
  vmid: number,
  action: PowerAction,
): Promise<void> {
  await running().api.post(`/guests/${hostId}/${vmid}/power/${action}`);
}

export async function openGuestScreen(
  hostId: number,
  vmid: number,
): Promise<{ token: string; sessionId?: string }> {
  try {
    const { data } = await running().api.post<{
      token: string;
      sessionId?: string;
    }>(`/guests/${hostId}/${vmid}/screen`);
    return data;
  } catch (error) {
    // The session tab shows the message as it is.
    throw new Error(errorText(error), { cause: error });
  }
}

/** The server's reason, or that Proxmox could not be reached. */
export function errorText(error: unknown): string {
  const data = axios.isAxiosError(error)
    ? (error.response?.data as { key?: unknown } | undefined)
    : undefined;
  return messageOf(data?.key, "errors.connect");
}

const PREFIX = `features.${PLUGIN_ID}.`;

/** A text key from the server, which is always one of this feature's. */
export function messageOf(key: unknown, fallback: string): string {
  return running().t(
    typeof key === "string" && key.startsWith(PREFIX)
      ? key.slice(PREFIX.length)
      : fallback,
  );
}

const asObject = (value: unknown): Record<string, unknown> => {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
};

const settingsOf = (host: PluginHostRecord): Record<string, unknown> =>
  asObject(host.pluginSettings?.[PLUGIN_ID]);

export const isProxmoxHost = (host: PluginHostRecord): boolean =>
  settingsOf(host).enableProxmox === true;

/** Which guest a host is, or null when it is not one. */
export function guestOf(host: PluginHostRecord): {
  vmid: number;
  hostId: number;
  syncId: string | null;
} | null {
  const link = asObject(asObject(settingsOf(host).proxmoxConfig).source);
  if (
    link.source !== "proxmox" ||
    typeof link.vmid !== "number" ||
    typeof link.sourceHostId !== "number"
  )
    return null;
  return {
    vmid: link.vmid,
    hostId: link.sourceHostId,
    syncId: typeof link.sourceSyncId === "string" ? link.sourceSyncId : null,
  };
}

/**
 * The Proxmox host a guest belongs to. Its sync id comes first: the number
 * differs between a server and a linked desktop.
 */
export function nodeOf(
  guest: { hostId: number; syncId: string | null },
  hosts: PluginHostRecord[],
): PluginHostRecord | undefined {
  return (
    (guest.syncId
      ? hosts.find((host) => host.syncId === guest.syncId)
      : undefined) ?? hosts.find((host) => Number(host.id) === guest.hostId)
  );
}
