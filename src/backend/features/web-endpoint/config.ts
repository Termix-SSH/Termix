/**
 * The web pages a host has, as its webUiConfig setting stores them. Same shape
 * and rules the Web Endpoint plugin had, so hosts from 26.12 need no edits.
 * The host form uses this file too.
 */

/**
 * How a page is reached: tunnel is over SSH, termix is over SSH or from the
 * Termix server (termixRoute), direct is from the browser itself.
 */
type WebEndpointAccess = "direct" | "tunnel" | "termix";
/** Kept from 26.12. Every page opens in a tab now. */
type WebEndpointRender = "external" | "embedded";
/** Auto uses SSH when the host has it. */
type WebEndpointTermixRoute = "auto" | "tunnel" | "direct";

/** One web page of a host. */
export interface WebEndpoint {
  /** Never changes. The tab and the tunnel are named after it. */
  id: string;
  label: string;
  scheme: "http" | "https";
  port: number;
  /** The page to start on. */
  path?: string;
  access: WebEndpointAccess;
  render: WebEndpointRender;
  /**
   * Kept from 26.12 and no longer used: a bad certificate is asked about once,
   * and tunnels only listen on this machine.
   */
  ignoreCert?: boolean;
  bindHost?: string;
  localPort?: number;
  /** Only with termix access. Left unset it is "auto". */
  termixRoute?: WebEndpointTermixRoute;
}

export interface WebUiConfig {
  endpoints: WebEndpoint[];
}

/** Who connects: over SSH, this server, or the browser itself. */
export function wayTo(
  endpoint: WebEndpoint,
  hasSsh: boolean,
): "ssh" | "server" | "client" {
  if (endpoint.access === "direct") return "client";
  if (endpoint.access === "tunnel") return "ssh";
  if (endpoint.termixRoute === "direct") return "server";
  return endpoint.termixRoute === "tunnel" || hasSsh ? "ssh" : "server";
}

export const MAX_WEB_ENDPOINTS = 16;
export const MAX_WEB_ENDPOINT_LABEL_LENGTH = 64;

const SCHEMES = new Set(["http", "https"]);
const ACCESS_VALUES = new Set(["direct", "tunnel", "termix"]);
const RENDER_VALUES = new Set(["external", "embedded"]);

const MIN_PORT = 1;
const MAX_PORT = 65535;

function isValidPort(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_PORT &&
    value <= MAX_PORT
  );
}

/** By code, so a tab in front of // can't slip past the path check. */
function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * The path with a leading "/", or null when it could lead to another server.
 * Refused rather than cleaned, so nothing else has to clean it the same way.
 */
export function normalizePath(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return "/";
  if (typeof raw !== "string") return null;
  if (hasControlCharacter(raw)) return null;

  const path = raw.startsWith("/") ? raw : `/${raw}`;

  if (path.startsWith("//")) return null;
  if (/^\/[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  if (path.includes("\\")) return null;

  return path;
}

/** A plain host name or address, null for anything else. */
function normalizeBindHost(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string") return null;

  const value = raw.trim();
  if (!value) return undefined;
  if (value.length > 253) return null;
  if (hasControlCharacter(value)) return null;

  const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
  const HOSTNAME =
    /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
  const IPV6_BRACKETED = /^\[[0-9A-Fa-f:.]+\]$/;

  if (IPV4.test(value)) {
    return value.split(".").every((part) => Number(part) <= 255) ? value : null;
  }
  if (IPV6_BRACKETED.test(value) || HOSTNAME.test(value)) return value;
  return null;
}

function normalizeEndpoint(raw: unknown): WebEndpoint | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Record<string, unknown>;

  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (!id) return null;

  const label = typeof input.label === "string" ? input.label.trim() : "";
  if (!label) return null;

  const scheme = input.scheme;
  if (typeof scheme !== "string" || !SCHEMES.has(scheme)) return null;

  if (!isValidPort(input.port)) return null;

  const path = normalizePath(input.path);
  if (path === null) return null;

  const access = input.access;
  if (typeof access !== "string" || !ACCESS_VALUES.has(access)) return null;

  const render = input.render;
  if (typeof render !== "string" || !RENDER_VALUES.has(render)) return null;

  const isTunnel = access === "tunnel";

  const endpoint: WebEndpoint = {
    id,
    label: label.slice(0, MAX_WEB_ENDPOINT_LABEL_LENGTH),
    scheme: scheme as WebEndpoint["scheme"],
    port: input.port,
    path,
    access: access as WebEndpoint["access"],
    render: render as WebEndpoint["render"],
    ignoreCert: !isTunnel && input.ignoreCert === true,
  };

  if (
    access === "termix" &&
    (input.termixRoute === "tunnel" || input.termixRoute === "direct")
  ) {
    endpoint.termixRoute = input.termixRoute;
  }

  if (isTunnel) {
    const bindHost = normalizeBindHost(input.bindHost);
    if (bindHost === null) return null;
    if (bindHost !== undefined) endpoint.bindHost = bindHost;

    if (input.localPort !== undefined && input.localPort !== null) {
      if (!isValidPort(input.localPort)) return null;
      endpoint.localPort = input.localPort;
    }
  }

  return endpoint;
}

/** Leaves out what it refuses, so one bad row can't lose the whole host. */
export function normalizeWebEndpoints(raw: unknown): WebEndpoint[] {
  if (!Array.isArray(raw)) return [];

  const seen = new Set<string>();
  const endpoints: WebEndpoint[] = [];

  for (const candidate of raw) {
    if (endpoints.length >= MAX_WEB_ENDPOINTS) break;
    const endpoint = normalizeEndpoint(candidate);
    if (!endpoint) continue;
    if (seen.has(endpoint.id)) continue;
    seen.add(endpoint.id);
    endpoints.push(endpoint);
  }

  return endpoints;
}

/** Never throws: a broken value has no pages. */
export function parseWebUiConfig(raw: unknown): WebUiConfig {
  if (raw === undefined || raw === null) return { endpoints: [] };

  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { endpoints: [] };
    }
  }

  if (!value || typeof value !== "object") return { endpoints: [] };
  return {
    endpoints: normalizeWebEndpoints(
      (value as { endpoints?: unknown }).endpoints,
    ),
  };
}

/** Null when no page is left, so the setting is cleared. */
export function serializeWebUiConfig(config: unknown): WebUiConfig | null {
  const endpoints = normalizeWebEndpoints(
    (config as { endpoints?: unknown } | null | undefined)?.endpoints,
  );
  if (endpoints.length === 0) return null;
  return { endpoints };
}
