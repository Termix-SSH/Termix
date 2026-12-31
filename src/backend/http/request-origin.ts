import type { Request } from "express";
import type { IncomingMessage } from "http";
import { BlockList, isIP } from "node:net";

function firstHeaderValue(value: string | string[] | undefined): string {
  if (!value) return "";
  const raw = Array.isArray(value) ? value[0] : value;
  return raw.split(",")[0].trim();
}

function normalizePort(value: string | string[] | undefined): string {
  const raw = firstHeaderValue(value);
  if (!/^\d+$/.test(raw)) return "";

  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "";

  return String(port);
}

function splitHostHeader(value: string | string[] | undefined): {
  host: string;
  port: string;
} {
  const raw = firstHeaderValue(value) || "localhost";

  if (raw.startsWith("[")) {
    const match = raw.match(/^(\[[^\]]+\])(?::(.+))?$/);
    return {
      host: match?.[1] || raw,
      port: normalizePort(match?.[2]),
    };
  }

  const parts = raw.split(":");
  if (parts.length === 2) {
    return {
      host: parts[0] || "localhost",
      port: normalizePort(parts[1]),
    };
  }

  return {
    host: raw,
    port: "",
  };
}

export function normalizeBasePath(value: unknown): string {
  if (typeof value !== "string") return "";
  let basePath = value.split(",")[0].trim();
  if (!basePath) return "";

  try {
    if (/^https?:\/\//i.test(basePath)) {
      basePath = new URL(basePath).pathname;
    }
  } catch {
    return "";
  }

  basePath = basePath.split("?")[0].split("#")[0].trim();
  if (!basePath || basePath === "/") return "";
  if (basePath.startsWith("//") || basePath.includes("\\")) return "";
  if (!basePath.startsWith("/")) basePath = `/${basePath}`;
  // A loop, since /\/+$/ takes quadratic time on a long header
  let end = basePath.length;
  while (end > 0 && basePath[end - 1] === "/") end--;
  return basePath.slice(0, end);
}

const loopback = new BlockList();
loopback.addSubnet("127.0.0.0", 8, "ipv4");
loopback.addAddress("::1", "ipv6");

function isLoopback(address: string): boolean {
  const family = isIP(address);
  return (
    family !== 0 && loopback.check(address, family === 4 ? "ipv4" : "ipv6")
  );
}

/** This machine by name: `localhost`, or an address on loopback. */
export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return host === "localhost" || isLoopback(host);
}

/**
 * Real client IP after Express has applied its configured proxy trust policy.
 * A socket upgrade never went through Express, so it gets the same policy
 * here: X-Forwarded-For counts only as far back as loopback proxies wrote it.
 */
export function getClientIp(req: Request | IncomingMessage): string {
  if ("ip" in req && req.ip) return req.ip;

  let address = req.socket?.remoteAddress;
  if (!address) return "unknown";
  const forwarded = [req.headers?.["x-forwarded-for"] ?? []]
    .flat()
    .join(",")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  while (isLoopback(address) && forwarded.length > 0) {
    address = forwarded.pop() as string;
  }
  return address;
}

export function getRequestOrigin(req: Request | IncomingMessage): string {
  let protocol: string;
  const protoHeader = req.headers["x-forwarded-proto"];

  if (protoHeader) {
    const raw =
      typeof protoHeader === "string"
        ? protoHeader.split(",")[0].trim()
        : protoHeader[0];
    // Normalize WebSocket protocols to their HTTP equivalents
    protocol = raw === "wss" ? "https" : raw === "ws" ? "http" : raw;
  } else if ("protocol" in req && req.protocol) {
    protocol = req.protocol;
  } else {
    protocol = (req.socket as unknown as { encrypted?: boolean }).encrypted
      ? "https"
      : "http";
  }

  let port = normalizePort(req.headers["x-forwarded-port"]);
  const { host, port: hostPort } = splitHostHeader(
    req.headers["x-forwarded-host"] || req.headers.host,
  );
  port ||= hostPort;

  // The default port of either protocol. "https" with port 80 comes from a
  // chain of proxies: one ended TLS and the next named its own port.
  if (!port || port === "80" || port === "443") return `${protocol}://${host}`;
  return `${protocol}://${host}:${port}`;
}

function withForcedHttps(origin: string): string {
  // OIDC_FORCE_HTTPS is the 2.9 name. Installs that set it still work,
  // so it stays until a release that says to rename it.
  const forceHttps =
    process.env.EXTERNAL_FORCE_HTTPS ?? process.env.OIDC_FORCE_HTTPS;
  return forceHttps === "true" ? origin.replace(/^http:/, "https:") : origin;
}

/** Every host name the request says it is for, in lower case. */
export function requestHosts(req: IncomingMessage): string[] {
  return [req.headers.host, req.headers["x-forwarded-host"]]
    .flatMap((value) => String(value ?? "").split(","))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

/** Whether the page in the Origin header is on this server. */
function isOwnPage(req: IncomingMessage, origin: URL): boolean {
  return (
    req.headers["sec-fetch-site"] === "same-origin" ||
    requestHosts(req).includes(origin.host.toLowerCase())
  );
}

export function getRequestBasePath(req: Request | IncomingMessage): string {
  const envBasePath = normalizeBasePath(
    process.env.BASE_PATH || process.env.VITE_BASE_PATH,
  );
  if (envBasePath) return envBasePath;

  return (
    normalizeBasePath(firstHeaderValue(req.headers["x-forwarded-prefix"])) ||
    normalizeBasePath(firstHeaderValue(req.headers["x-script-name"])) ||
    normalizeBasePath(firstHeaderValue(req.headers["x-original-prefix"]))
  );
}

export function getRequestBaseUrl(req: Request | IncomingMessage): string {
  return `${getRequestOrigin(req)}${getRequestBasePath(req)}`;
}

export function getRequestBaseUrlWithForceHTTPS(
  req: Request | IncomingMessage,
): string {
  return `${withForcedHttps(getRequestOrigin(req))}${getRequestBasePath(req)}`;
}

/**
 * The address the page that opened a socket is on. The browser names it in
 * Origin, so it is right even when a proxy in front sends the wrong protocol
 * or port. Without one of our own pages it comes from the proxy headers.
 */
export function getSocketBaseUrl(req: IncomingMessage): string {
  const page = req.headers.origin;
  if (page && /^https?:/i.test(page) && URL.canParse(page)) {
    const url = new URL(page);
    if (isOwnPage(req, url)) {
      return `${withForcedHttps(url.origin)}${getRequestBasePath(req)}`;
    }
  }
  return getRequestBaseUrlWithForceHTTPS(req);
}
