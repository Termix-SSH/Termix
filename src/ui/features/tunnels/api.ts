import { wait } from "@/lib/wait";
import type { PluginApiClient } from "@/app-api";
import type {
  C2STunnelPreset,
  SavedHostTunnels,
  TunnelConnectRequest,
  TunnelConnection,
  TunnelStatus,
} from "../../../types/tunnels/types";
import { readServerEvents } from "@/lib/server-events";
import type { UserEventsClient } from "@/api/user-events";

export type TunnelStatusMap = Record<string, TunnelStatus>;

let client: PluginApiClient | null = null;
let remoteClient: PluginApiClient | null = null;
let openStream: ((init: RequestInit) => Promise<Response>) | null = null;
let shellEvents: UserEventsClient | null = null;
/** The last list the shared stream sent, for whoever subscribes later. */
let lastShared: TunnelStatusMap | null = null;

interface TunnelsTransport {
  /** app.fetch for the status stream, which carries core's auth. */
  stream?: (init: RequestInit) => Promise<Response>;
  /** The app's one event stream, used in place of an own stream. */
  events?: UserEventsClient | null;
  /** The connected remote server's client, on the desktop app. */
  remote?: PluginApiClient | null;
}

/** Set from activate with app.api, cleared on deactivate. */
export function setTunnelsApi(
  api: PluginApiClient | null,
  transport: TunnelsTransport = {},
): void {
  client = api;
  remoteClient = api ? (transport.remote ?? null) : null;
  openStream = api ? (transport.stream ?? null) : null;
  shellEvents = api ? (transport.events ?? null) : null;
  lastShared = null;
}

function api(): PluginApiClient {
  if (!client) throw new Error("The tunnels plugin is not active");
  return client;
}

// Tunnel status is a process-local, in-memory view, so reading it is always
// safe. connectTunnel/disconnectTunnel/cancelTunnel always target the local
// embedded backend: they address a host by numeric id, and a synced host has
// a different numeric id in each database (only its syncId matches), so
// routing them to a remote backend would need a local-to-remote id lookup
// that does not exist yet.

/** Whether a connected tunnel serves web pages, and over which scheme. */
export async function getWebTarget(
  tunnelName: string,
): Promise<"http" | "https" | null> {
  const response = await api().post<{ scheme: "http" | "https" | null }>(
    "/web-target",
    { tunnelName },
  );
  return response.data?.scheme ?? null;
}

export async function getTunnelStatuses(): Promise<TunnelStatusMap> {
  const response = await api().get<TunnelStatusMap>("/status");
  return response.data || {};
}

/**
 * Local statuses win a name collision with remote ones, since every control
 * targets the local backend.
 */
export function mergeTunnelStatuses(
  local: TunnelStatusMap,
  remote: TunnelStatusMap,
): TunnelStatusMap {
  return { ...remote, ...local };
}

function streamUrl(): string | null {
  const base = (client as unknown as { defaults?: { baseURL?: string } })
    ?.defaults?.baseURL;
  if (base === undefined) return null;
  return `${base.replace(/\/$/, "")}/plugin-api/tunnels/status/stream`;
}

interface SubscribeOptions {
  /** Replaces the default fetch, for tests. */
  fetchImpl?: typeof fetch;
  /** Statuses from a connected remote server, polled and merged in. */
  fetchRemote?: () => Promise<TunnelStatusMap>;
  /** Replaces the local status route, for tests. */
  fetchLocal?: () => Promise<TunnelStatusMap>;
  pollIntervalMs?: number;
}

/**
 * Live tunnel statuses over the plugin's event stream, reconnecting after a
 * drop. Falls back to polling when the stream URL cannot be worked out.
 */
export function subscribeTunnelStatuses(
  onStatuses: (statuses: TunnelStatusMap) => void,
  onError?: () => void,
  options: SubscribeOptions = {},
): () => void {
  const controller = new AbortController();
  const fetchImpl = options.fetchImpl ?? fetch;
  const pollIntervalMs = options.pollIntervalMs ?? 5000;
  let latestLocal: TunnelStatusMap = {};
  let latestRemote: TunnelStatusMap = {};
  // The server sends a snapshot as soon as the stream opens, so until one
  // arrives the stream may be held back by a buffering proxy.
  let streamLive = false;
  const fetchLocal = options.fetchLocal ?? getTunnelStatuses;
  const { signal } = controller;

  const emit = () => onStatuses(mergeTunnelStatuses(latestLocal, latestRemote));

  // A test hands in fetchImpl and a base URL; the app hands in app.fetch.
  const url = options.fetchImpl ? streamUrl() : null;
  const connect: ((init: RequestInit) => Promise<Response>) | null = url
    ? (init) => fetchImpl(url, { credentials: "include", ...init })
    : openStream;
  const fetchRemote =
    options.fetchRemote ??
    (remoteClient
      ? async () => {
          const response = await remoteClient!.get<TunnelStatusMap>("/status");
          return response.data || {};
        }
      : undefined);

  const events = options.fetchImpl ? null : shellEvents;
  if (events) {
    const offs = [
      events.on("tunnel-statuses", (data) => {
        lastShared = data as TunnelStatusMap;
        latestLocal = lastShared;
        streamLive = true;
        emit();
      }),
      events.onStatus((up) => {
        if (up) return;
        streamLive = false;
        lastShared = null;
        onError?.();
      }),
      events.want("tunnels"),
    ];
    signal.addEventListener("abort", () => offs.forEach((off) => off()));
    if (lastShared) {
      latestLocal = lastShared;
      streamLive = true;
      emit();
    }
  }

  void (async () => {
    while (!events && !signal.aborted) {
      if (!connect) {
        try {
          latestLocal = await fetchLocal();
          emit();
        } catch {
          onError?.();
        }
        await wait(pollIntervalMs, signal);
        continue;
      }

      try {
        const response = await connect({
          headers: { Accept: "text/event-stream" },
          signal,
        });
        await readServerEvents(
          response,
          signal,
          (event) => {
            if (event.event !== "statuses") return;
            try {
              latestLocal = JSON.parse(event.data) as TunnelStatusMap;
              streamLive = true;
              emit();
            } catch {
              onError?.();
            }
          },
          () => {
            streamLive = false;
          },
        );
        if (!signal.aborted) onError?.();
      } catch {
        if (!signal.aborted) onError?.();
      }
      if (!signal.aborted) await wait(1000, signal);
    }
  })();

  if (events || connect) {
    void (async () => {
      // The stream normally answers well before this.
      await wait(Math.min(1000, pollIntervalMs), signal);
      while (!signal.aborted) {
        if (!streamLive) {
          try {
            const statuses = await fetchLocal();
            if (!streamLive && !signal.aborted) {
              latestLocal = statuses;
              emit();
            }
          } catch {
            // The stream reports its own failures.
          }
        }
        await wait(pollIntervalMs, signal);
      }
    })();
  }

  if (fetchRemote) {
    void (async () => {
      while (!signal.aborted) {
        try {
          latestRemote = await fetchRemote();
          emit();
        } catch {
          // A remote that is down just contributes nothing.
        }
        await wait(pollIntervalMs, signal);
      }
    })();
  }

  return () => controller.abort();
}

export async function connectTunnel(
  request: TunnelConnectRequest,
): Promise<void> {
  await api().post("/connect", request);
}

export async function disconnectTunnel(tunnelName: string): Promise<void> {
  await api().post("/disconnect", { tunnelName });
}

export async function cancelTunnel(tunnelName: string): Promise<void> {
  await api().post("/cancel", { tunnelName });
}

export async function getC2STunnelPresets(): Promise<C2STunnelPreset[]> {
  const response = await api().get<C2STunnelPreset[]>("/presets");
  return response.data || [];
}

export async function createC2STunnelPreset(data: {
  name: string;
  config: TunnelConnection[];
  platform?: string;
  computerName?: string;
}): Promise<C2STunnelPreset> {
  const response = await api().post<C2STunnelPreset>("/presets", data);
  return response.data;
}

export async function updateC2STunnelPreset(
  id: number,
  data: Partial<{
    name: string;
    config: TunnelConnection[];
    platform: string;
    computerName: string;
  }>,
): Promise<C2STunnelPreset> {
  const response = await api().put<C2STunnelPreset>(`/presets/${id}`, data);
  return response.data;
}

export async function deleteC2STunnelPreset(id: number): Promise<void> {
  await api().delete(`/presets/${id}`);
}

export async function getSavedTunnels(): Promise<SavedHostTunnels[]> {
  const response = await api().get<SavedHostTunnels[]>("/saved");
  return response.data || [];
}

export async function saveHostTunnels(
  hostId: number,
  connections: TunnelConnection[],
): Promise<void> {
  await api().put(`/saved/${hostId}`, { connections });
}

export interface X11App {
  id: string;
  hostId: number;
  hostName: string;
  command: string;
  startedAt: string;
  running: boolean;
  exitCode: number | null;
  output: string;
}

export async function listX11Apps(): Promise<{
  configured: boolean;
  apps: X11App[];
}> {
  return (await api().get<{ configured: boolean; apps: X11App[] }>("/x11/apps"))
    .data;
}

export async function startX11App(
  hostId: number,
  command: string,
): Promise<X11App> {
  return (await api().post<X11App>("/x11/apps", { hostId, command })).data;
}

export async function stopX11App(id: string): Promise<void> {
  await api().delete(`/x11/apps/${encodeURIComponent(id)}`);
}
