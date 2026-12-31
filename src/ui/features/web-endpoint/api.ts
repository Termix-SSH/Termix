import type { PluginApiClient, PluginHostRecord, TermixApp } from "@/app-api";
import {
  resolveConnectionOrigin,
  type ConnectionOrigin,
} from "@/api/connection-origin";
import { isElectron } from "@/lib/electron";
import { pluginHttpUrl } from "@/api/plugin-transport";
import { resolveRemoteHostId } from "@/api/remote-server-api";
import { remoteServerUrl as linkedServerUrl } from "@/plugin-host/desktop";
import { openPage, PLUGIN_ID, TAB_TYPE } from "./pages";
import type { WebEndpoint } from "../../../backend/features/web-endpoint/config";

type App = Pick<TermixApp, "apiFor" | "tabs">;

let app: App | null = null;

/** Set in activate, cleared when the feature stops. */
export function setWebPagesApp(next: App | null): void {
  app = next;
}

/** Opens a saved page from outside a tab, like a card. */
export function openSavedPage(host: PluginHostRecord, page: WebEndpoint): void {
  if (app) openPage(host, page, app.tabs);
}

function api(origin: ConnectionOrigin): PluginApiClient {
  if (!app) throw new Error("Web pages are not active");
  return app.apiFor(origin);
}

/** A certificate the browser would warn about. */
export interface PageCertificate {
  fingerprint: string;
  subject: string;
  issuer: string;
  validTo: string;
  /** Another one was accepted for this page before. */
  changed: boolean;
}

/** How to show an opened page. */
export type OpenedPage =
  /** The browser goes to the host itself. */
  | { mode: "direct"; url: string }
  /** Through Termix, under this address. */
  | {
      mode: "page";
      ticket: string;
      url: string;
      start: string;
      origin: ConnectionOrigin;
    }
  /** A native view of the desktop app. */
  | { mode: "view"; grant: string };

export class PageError extends Error {
  code?: string;
  requestTab?: string | null;
  requestKind?: string | null;
  certificate?: PageCertificate;
}

function pageError(error: unknown): PageError {
  if (error instanceof PageError) return error;
  const data = (error as { response?: { data?: Record<string, unknown> } })
    ?.response?.data;
  const text =
    typeof data?.error === "string"
      ? data.error
      : error instanceof Error
        ? error.message
        : String(error);
  const result = new PageError(text);
  if (typeof data?.code === "string") result.code = data.code;
  if (typeof data?.requestTab === "string") {
    result.requestTab = data.requestTab;
  }
  if (typeof data?.requestKind === "string") {
    result.requestKind = data.requestKind;
  }
  if (data?.certificate) {
    result.certificate = data.certificate as PageCertificate;
  }
  return result;
}

type HostRef = Pick<PluginHostRecord, "id" | "syncId" | "connectionOrigin">;

/** Which server opens the page, and the host's id there. */
async function whereIs(
  host: HostRef,
): Promise<{ origin: ConnectionOrigin; hostId: number }> {
  const origin = await resolveConnectionOrigin(host);
  if (!isElectron() || origin !== "remote") {
    return { origin, hostId: Number(host.id) };
  }
  const hostId = await resolveRemoteHostId(host.syncId);
  if (hostId === null) {
    const error = new PageError("The host is not on the linked server");
    error.code = "not-synced";
    throw error;
  }
  return { origin, hostId };
}

/** When a page's certificate ends, in milliseconds. */
export interface KnownCertificate {
  endpointId: string;
  validFrom: number;
  validTo: number;
}

/** What the server knows about a host's pages. Nothing is dialed. */
export async function pageCertificates(
  host: HostRef,
): Promise<KnownCertificate[]> {
  const { origin, hostId } = await whereIs(host);
  const { data } = await api(origin).get<{
    certificates: KnownCertificate[];
  }>(`/certificates/${hostId}`);
  return data.certificates;
}

/** Connects and returns how to show the page. */
export async function launchPage(
  host: HostRef,
  endpointId: string,
  trust?: string,
  scheme?: "http" | "https",
): Promise<OpenedPage> {
  try {
    // A tunnel's page is served by the backend that runs the tunnel.
    const { origin, hostId } = scheme
      ? { origin: "local" as const, hostId: Number(host.id) }
      : await whereIs(host);
    const root = await pluginHttpUrl(PLUGIN_ID, "", origin);
    if (!root) throw new Error("No server is linked");
    const { data } = await api(origin).post<
      | { mode: "direct"; url: string }
      | { mode: "page"; ticket: string; path: string; start: string }
      | { mode: "view"; grant: string }
    >("/launch", {
      hostId,
      endpointId,
      base: new URL(root).pathname,
      ...(trust ? { trust } : {}),
      ...(scheme ? { scheme } : {}),
    });
    if (data.mode !== "page") return data;
    return {
      mode: "page",
      ticket: data.ticket,
      url: root + data.path,
      start: data.start,
      origin,
    };
  } catch (error) {
    throw pageError(error);
  }
}

export async function signInToPage(
  origin: ConnectionOrigin,
  ticket: string,
  username: string,
  password: string,
): Promise<void> {
  try {
    await api(origin).post("/sign-in", { ticket, username, password });
  } catch (error) {
    throw pageError(error);
  }
}

/**
 * Opens the page in a window of its own: one of the desktop app's when its own
 * server connects, else a browser tab with only the page.
 */
export async function openPageWindow(
  host: HostRef,
  endpointId: string,
): Promise<void> {
  const params = (hostId: string | number) =>
    `?view=${TAB_TYPE}&hostId=${hostId}&page=${encodeURIComponent(endpointId)}`;
  if (!isElectron()) {
    // At once, while the click still counts.
    window.open(
      window.location.pathname + params(host.id),
      "_blank",
      "noopener",
    );
    return;
  }
  try {
    const { origin, hostId } = await whereIs(host);
    if (origin === "local") {
      await api(origin).post("/open-window", { hostId, endpointId });
      return;
    }
    const server = await linkedServerUrl();
    if (server) {
      window.open(
        `${server.replace(/\/+$/, "")}/${params(hostId)}`,
        "_blank",
        "noopener",
      );
    }
  } catch (error) {
    throw pageError(error);
  }
}
