import { isElectron } from "@/lib/electron";
import {
  resolveConnectionOrigin,
  type ConnectionOrigin,
} from "@/lib/connection-origin";
import { pluginHttpUrl } from "@/lib/plugin-transport";
import { resolveRemoteHostId } from "@/lib/remote-server-api";
import { remoteServerUrl as linkedServerUrl } from "@/plugin-host/desktop";
import { apiError, guacamoleApi } from "./guacamole-api";
import { PLUGIN_ID } from "./host-remote";
import { anyErrorMessage } from "@/lib/error-message";

export interface MoonlightStatus {
  configured: boolean;
  reachable: boolean;
  code?: string;
}

export interface MoonlightPc {
  id: number;
  name: string;
  address: string;
  port: number | null;
  paired: boolean;
  online: boolean;
}

export interface MoonlightPcApp {
  id: number;
  title: string;
}

export type MoonlightPairState = "waiting" | "paired" | "failed" | "expired";

/** The server's error codes that have their own text. */
const ERROR_KEYS: Record<string, string> = {
  "not-configured": "hosts.moonlight.notConfigured",
  "bad-login": "hosts.moonlight.errorBadLogin",
  unreachable: "hosts.moonlight.errorUnreachable",
  "needs-admin": "hosts.moonlight.errorNeedsAdmin",
  refused: "hosts.moonlight.errorRefused",
  "recording-required": "hosts.moonlight.errorRecordingRequired",
  "not-linked": "hosts.moonlight.errorNotLinked",
  "not-paired": "hosts.moonlight.errorNotPaired",
  offline: "hosts.moonlight.errorOffline",
  "no-apps": "hosts.moonlight.errorNoApps",
};

export function moonlightErrorText(
  t: (key: string) => string,
  error: unknown,
): string {
  const { code } = (error ?? {}) as { code?: string };
  const key = code ? ERROR_KEYS[code] : undefined;
  return key ? t(key) : anyErrorMessage(error);
}

/** On the desktop, Moonlight Web is set up on the linked server when there is one. */
export async function moonlightOrigin(
  connectionOrigin?: ConnectionOrigin | null,
): Promise<ConnectionOrigin> {
  if (!isElectron()) return "local";
  return resolveConnectionOrigin(
    { connectionOrigin },
    { defaultRemote: !!(await linkedServerUrl()) },
  );
}

async function request<T>(
  action: string,
  send: () => Promise<{ data: unknown }>,
): Promise<T> {
  try {
    return (await send()).data as T;
  } catch (error) {
    throw apiError(error, action);
  }
}

export function getMoonlightStatus(
  origin: ConnectionOrigin,
): Promise<MoonlightStatus> {
  return request("check Moonlight Web", () =>
    guacamoleApi(origin).get("/moonlight/status"),
  );
}

export async function listMoonlightPcs(
  origin: ConnectionOrigin,
): Promise<MoonlightPc[]> {
  const data = await request<{ hosts: MoonlightPc[] }>("list PCs", () =>
    guacamoleApi(origin).get("/moonlight/hosts"),
  );
  return data.hosts;
}

export async function addMoonlightPc(
  origin: ConnectionOrigin,
  address: string,
  port: number,
): Promise<MoonlightPc> {
  const data = await request<{ host: MoonlightPc }>("add the PC", () =>
    guacamoleApi(origin).post("/moonlight/hosts", { address, port }),
  );
  return data.host;
}

export async function listMoonlightApps(
  origin: ConnectionOrigin,
  pcId: number,
): Promise<MoonlightPcApp[]> {
  const data = await request<{ apps: MoonlightPcApp[] }>("list apps", () =>
    guacamoleApi(origin).get(`/moonlight/hosts/${pcId}/apps`),
  );
  return data.apps;
}

export function startMoonlightPairing(
  origin: ConnectionOrigin,
  pcId: number,
): Promise<{ id: string; pin: string }> {
  return request("start pairing", () =>
    guacamoleApi(origin).post(`/moonlight/hosts/${pcId}/pair`, {}),
  );
}

export async function getMoonlightPairing(
  origin: ConnectionOrigin,
  job: string,
): Promise<MoonlightPairState> {
  const data = await request<{ state: MoonlightPairState }>(
    "check pairing",
    () =>
      guacamoleApi(origin).get(`/moonlight/pair/${encodeURIComponent(job)}`),
  );
  return data.state;
}

/** Asks for a stream and returns the page to frame. */
export async function launchMoonlight(
  origin: ConnectionOrigin,
  hostId: number,
  syncId?: string | null,
): Promise<{ url: string; app: string }> {
  const remote = isElectron() && origin === "remote";
  const id = remote ? await resolveRemoteHostId(syncId) : hostId;
  if (id == null) {
    throw new Error("The synced host does not exist on the remote server");
  }
  const data = await request<{ proxyUrl: string; app: string }>(
    "open the stream",
    () => guacamoleApi(origin).post(`/moonlight/launch/${id}`, {}),
  );
  const url = await pluginHttpUrl(PLUGIN_ID, data.proxyUrl, origin);
  if (!url) throw new Error("No server is linked");
  return { url, app: data.app };
}
