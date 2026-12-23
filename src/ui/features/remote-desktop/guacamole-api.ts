import type { PluginApiClient, TermixApp } from "@/app-api";
import { isElectron } from "@/lib/electron";
import { resolveRemoteHostId } from "@/lib/remote-server-api";
import { type ConnectionOrigin } from "@/lib/connection-origin";
import { recordingRefusal } from "@/features/session-recording/live";
import type { GuacamoleConfig } from "./guacamole-config";
import { type Protocol } from "./host-remote";
import { anyErrorMessage } from "@/lib/error-message";

let app: Pick<TermixApp, "apiFor"> | null = null;

/** Set in activate, cleared on deactivate. */
export function setRemoteDesktopApp(next: Pick<TermixApp, "apiFor"> | null) {
  app = next;
}

/**
 * Picks the backend that will actually serve this session, so the token and
 * status come from the same place as the connection.
 *
 * Outside Electron there is only one backend. Inside it, a host left on
 * Default still resolves to the connected server -- asking the embedded
 * backend would report the guacd *it* can reach rather than the one serving
 * the session. A host explicitly set to "This Device" is
 * served by the embedded backend against the user's own guacd, so its calls
 * have to go there instead.
 *
 * Callers pass the origin explicitly rather than defaulting it: a default
 * silently sent a missed call site to the remote server, which fails with a
 * bare network error on a desktop that has none configured.
 */
export function guacamoleApi(origin: ConnectionOrigin): PluginApiClient {
  if (!app) throw new Error("Remote Desktop is not active");
  return app.apiFor(origin);
}

/** An Error that keeps the server's code, such as "access-required". */
export interface RemoteApiError extends Error {
  code?: string;
  requestTab?: string | null;
  requestKind?: string | null;
}

export function apiError(error: unknown, action: string): RemoteApiError {
  const wrapped: RemoteApiError = new Error(
    anyErrorMessage(error, `Failed to ${action}`),
  );
  const data = (
    error as {
      response?: {
        data?: { code?: unknown; requestTab?: unknown; requestKind?: unknown };
      };
    }
  )?.response?.data;
  if (typeof data?.code === "string") wrapped.code = data.code;
  if (typeof data?.requestTab === "string")
    wrapped.requestTab = data.requestTab;
  if (typeof data?.requestKind === "string")
    wrapped.requestKind = data.requestKind;
  return wrapped;
}

/** What a RustDesk session sends besides its login. */
export interface RustdeskRequest {
  /** Codecs this browser plays, best first. */
  codecs: string;
  /** The 2FA code the user just typed. */
  code?: string;
  /** Quick Connect's own server and options, under their setting names. */
  fields?: Record<string, string>;
}

function rustdeskParams(request?: RustdeskRequest): Record<string, string> {
  if (!request) return {};
  return {
    ...request.fields,
    rustdeskCodecs: request.codecs,
    ...(request.code ? { promptedCode: request.code } : {}),
  };
}

interface GuacamoleTokenRequest {
  protocol: Protocol;
  hostname: string;
  port?: number;
  username?: string;
  password?: string;
  /** A saved credential the server resolves; wins over username and password. */
  credentialId?: number;
  /** Start without the user's input. Only ever turns it on. */
  viewOnly?: boolean;
  domain?: string;
  security?: string;
  ignoreCert?: boolean;
  guacamoleConfig?: GuacamoleConfig;
  rustdesk?: RustdeskRequest;
}

interface GuacamoleTokenResponse {
  token: string;
  guacamoleConnectionId?: string | null;
  termixConnectId?: string;
  /** Set when guacd records it. */
  recorded?: boolean;
  /** Not up yet: ask again. There is no token. */
  waking?: boolean;
  /** Why a host with Wake before connecting could not be woken. */
  wakeProblem?: string;
}

const WAKE_POLL_MS = 3_000;

function toGuacamoleParams(
  config: GuacamoleTokenRequest["guacamoleConfig"],
): Record<string, unknown> {
  if (!config) return {};

  const params: Record<string, unknown> = {};

  const mappings: Record<string, string> = {
    colorDepth: "color-depth",
    resizeMethod: "resize-method",
    forceLossless: "force-lossless",
    disableAudio: "disable-audio",
    enableAudioInput: "enable-audio-input",
    enableWallpaper: "enable-wallpaper",
    enableTheming: "enable-theming",
    enableFontSmoothing: "enable-font-smoothing",
    enableFullWindowDrag: "enable-full-window-drag",
    enableDesktopComposition: "enable-desktop-composition",
    enableMenuAnimations: "enable-menu-animations",
    disableBitmapCaching: "disable-bitmap-caching",
    disableOffscreenCaching: "disable-offscreen-caching",
    disableGlyphCaching: "disable-glyph-caching",
    disableGfx: "disable-gfx",
    enablePrinting: "enable-printing",
    printerName: "printer-name",
    enableDrive: "enable-drive",
    driveName: "drive-name",
    drivePath: "drive-path",
    createDrivePath: "create-drive-path",
    disableDownload: "disable-download",
    disableUpload: "disable-upload",
    enableTouch: "enable-touch",
    clientName: "client-name",
    initialProgram: "initial-program",
    serverLayout: "server-layout",
    gatewayHostname: "gateway-hostname",
    gatewayPort: "gateway-port",
    gatewayUsername: "gateway-username",
    gatewayPassword: "gateway-password",
    gatewayDomain: "gateway-domain",
    remoteApp: "remote-app",
    remoteAppDir: "remote-app-dir",
    remoteAppArgs: "remote-app-args",
    normalizeClipboard: "normalize-clipboard",
    disableCopy: "disable-copy",
    disablePaste: "disable-paste",
    swapRedBlue: "swap-red-blue",
    readOnly: "read-only",
    recordingPath: "recording-path",
    recordingName: "recording-name",
    createRecordingPath: "create-recording-path",
    recordingExcludeOutput: "recording-exclude-output",
    recordingExcludeMouse: "recording-exclude-mouse",
    recordingIncludeKeys: "recording-include-keys",
  };

  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined && value !== null && value !== "") {
      const paramName = mappings[key] || key;
      if (typeof value === "boolean") {
        params[paramName] = value ? "true" : "false";
      } else {
        params[paramName] = value;
      }
    }
  }

  return params;
}

export async function getGuacamoleToken(
  request: GuacamoleTokenRequest,
  origin: ConnectionOrigin,
): Promise<GuacamoleTokenResponse> {
  try {
    const guacParams = toGuacamoleParams(request.guacamoleConfig);

    const response = await guacamoleApi(origin).post<GuacamoleTokenResponse>(
      "/token",
      {
        type: request.protocol,
        hostname: request.hostname,
        port: request.port,
        username: request.username,
        password: request.password,
        credentialId: request.credentialId,
        ...(request.viewOnly ? { viewOnly: true } : {}),
        domain: request.domain,
        security: request.security,
        "ignore-cert": request.ignoreCert,
        ...guacParams,
        ...rustdeskParams(request.rustdesk),
      },
    );
    return response.data;
  } catch (error) {
    throw apiError(error, "get a connection token");
  }
}

/** Picked in the session bar for this one connection. */
export interface SessionChoices {
  quality: "auto" | "high" | "low";
  sound: boolean;
}

export async function getGuacamoleTokenFromHost(
  hostId: number,
  origin: ConnectionOrigin,
  protocol?: Protocol,
  promptedCredentials?: {
    username?: string;
    password?: string;
    domain?: string;
  },
  syncId?: string | null,
  tabInstanceId?: string,
  choices?: SessionChoices,
  rustdesk?: RustdeskRequest,
  wake?: { onWaking: () => void; stale: () => boolean },
): Promise<GuacamoleTokenResponse> {
  try {
    // A locally-originated session is served by the embedded backend, which
    // knows the host by its local id -- remapping it onto the remote
    // server's id would address the wrong row, or fail outright when no
    // server is configured at all.
    const useRemote = isElectron() && origin === "remote";
    const remoteHostId = useRemote ? await resolveRemoteHostId(syncId) : null;
    if (useRemote && remoteHostId == null) {
      throw new Error("The synced host does not exist on the remote server");
    }
    const targetHostId = remoteHostId ?? hostId;
    const ask = () =>
      guacamoleApi(origin).post<GuacamoleTokenResponse>(
        `/connect-host/${targetHostId}`,
        {
          canWait: true,
          ...(protocol ? { protocol } : {}),
          ...(tabInstanceId ? { tabInstanceId } : {}),
          ...(promptedCredentials?.username
            ? { promptedUsername: promptedCredentials.username }
            : {}),
          ...(promptedCredentials?.password
            ? { promptedPassword: promptedCredentials.password }
            : {}),
          ...(promptedCredentials
            ? { promptedDomain: promptedCredentials.domain ?? "" }
            : {}),
          ...(choices?.quality && choices.quality !== "auto"
            ? { quality: choices.quality }
            : {}),
          ...(choices?.sound === false ? { sound: false } : {}),
          ...rustdeskParams(rustdesk),
        },
      );
    let response = await ask();
    // The host is being woken; the server says when it is up or gives up.
    while (response.data.waking && !wake?.stale()) {
      wake?.onWaking();
      await new Promise((resolve) => setTimeout(resolve, WAKE_POLL_MS));
      if (wake?.stale()) break;
      response = await ask();
    }
    return response.data;
  } catch (error) {
    throw apiError(error, "get a connection token");
  }
}

export interface RemoteDesktopStatus {
  enabled: boolean;
  /** Missing on servers from before the built-in engine, which all use guacd. */
  engine?: "builtin" | "guacd";
  /** host and port are where the server dials guacd, after env overrides. */
  guacd: { status: string; host?: string; port?: number };
}

/** `probe: false` skips dialing guacd, for a caller that only needs `enabled`. */
export async function getGuacdStatus(
  origin: ConnectionOrigin,
  options: {
    probe?: boolean;
    hostId?: number;
    protocol?: Protocol;
    syncId?: string | null;
  } = {},
): Promise<RemoteDesktopStatus> {
  const params = new URLSearchParams();
  if (options.probe === false) params.set("probe", "0");
  if (options.hostId) {
    const useRemote = isElectron() && origin === "remote";
    const remoteHostId = useRemote
      ? await resolveRemoteHostId(options.syncId)
      : null;
    if (useRemote && remoteHostId == null) {
      throw new Error("The synced host does not exist on the remote server");
    }
    params.set("hostId", String(remoteHostId ?? options.hostId));
    if (options.protocol) params.set("protocol", options.protocol);
  }
  const query = params.toString();
  const response = await guacamoleApi(origin).get<RemoteDesktopStatus>(
    query ? `/status?${query}` : "/status",
  );
  return response.data;
}

export async function getGuacamoleConnectionId(
  connectId: string,
  origin: ConnectionOrigin,
  signal?: AbortSignal,
): Promise<string | null> {
  const response = await guacamoleApi(origin).get<{
    guacamoleConnectionId?: string | null;
  }>(`/connection/${encodeURIComponent(connectId)}`, { signal });
  return response.data.guacamoleConnectionId ?? null;
}

export async function nativeRdpAvailable(): Promise<boolean> {
  if (!isElectron()) return false;
  try {
    const response = await guacamoleApi("local").get<{ available: boolean }>(
      "/native-rdp",
    );
    return response.data.available === true;
  } catch {
    return false;
  }
}

/** Always the embedded backend: it is the one that can reach Electron. */
export async function openNativeRdp(request: {
  /** Lets the backend say no when the host has to be recorded. */
  hostId?: number;
  host: string;
  port?: number;
  username?: string;
  domain?: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const response = await guacamoleApi("local").post<{
      success: boolean;
      error?: string;
    }>("/native-rdp", request);
    return response.data;
  } catch (error) {
    const failure = apiError(error, "open the native client");
    const refused = recordingRefusal(failure);
    if (refused) return { success: false, error: refused };
    throw failure;
  }
}

let localEngine: Promise<boolean> | null = null;

/**
 * Whether a host left on Default should run on the linked server. With the
 * built-in engine this device can run the session itself, like SSH; with
 * guacd it can't unless the user runs one, so the server does it.
 */
export function remoteByDefault(): Promise<boolean> {
  localEngine ??= getGuacdStatus("local", { probe: false })
    .then((status) => status.engine !== "builtin")
    .catch(() => true);
  return localEngine;
}
