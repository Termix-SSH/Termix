import type { Agent } from "undici";
import type { Dispatcher } from "undici-types";
import {
  isElectronIpcAvailable,
  requestFromElectronMain,
} from "../utils/electron-ipc-bridge.js";
let directAgent: Agent | undefined;

const SYSTEM_PROXY_CACHE_TTL_MS = 5_000;
const systemProxyCache = new Map<
  string,
  { proxyUrl: string | null; expiresAt: number }
>();

export function clearResolvedProxyCache(): void {
  systemProxyCache.clear();
}

export function getEnvProxyUrl(targetUrl?: string): string | null {
  const proxyUrl =
    process.env.https_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.http_proxy ||
    process.env.HTTP_PROXY ||
    process.env.all_proxy ||
    process.env.ALL_PROXY;

  if (!proxyUrl) return null;

  if (targetUrl) {
    const noProxy = process.env.no_proxy || process.env.NO_PROXY || "";
    const target = new URL(targetUrl);
    // URL keeps the brackets around an IPv6 address.
    const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const port = target.port || (target.protocol === "https:" ? "443" : "80");

    for (const entry of noProxy.split(",")) {
      const trimmed = entry.trim().toLowerCase();
      if (!trimmed) continue;
      if (trimmed === "*") return null;

      // A bare IPv6 address has several colons, so none of them is a port.
      const [, host = trimmed, entryPort] =
        trimmed.match(/^\[(.+)\](?::(\d+))?$/) ??
        trimmed.match(/^([^:]+):(\d+)$/) ??
        [];
      if (entryPort && entryPort !== port) continue;

      const normalized = host.replace(/^\*\./, "").replace(/^\./, "");

      if (hostname === normalized || hostname.endsWith(`.${normalized}`)) {
        return null;
      }
    }
  }

  return proxyUrl;
}

// One agent per proxy, so connections to it are reused.
const proxyAgents = new Map<string, Dispatcher>();

async function proxyAgentFor(proxyUrl: string): Promise<Dispatcher> {
  const { ProxyAgent } = await import("undici");
  const { createSocksAgent, isSocksProxyUrl } =
    await import("./socks-agent.js");
  let agent = proxyAgents.get(proxyUrl);
  if (!agent) {
    agent = isSocksProxyUrl(proxyUrl)
      ? createSocksAgent(proxyUrl)
      : (new ProxyAgent(proxyUrl) as unknown as Dispatcher);
    proxyAgents.set(proxyUrl, agent);
  }
  return agent;
}

async function getProxyAgent(
  targetUrl?: string,
): Promise<Dispatcher | undefined> {
  const proxyUrl = getEnvProxyUrl(targetUrl);
  if (!proxyUrl) return undefined;
  return proxyAgentFor(proxyUrl);
}

export async function resolveProxyUrl(
  targetUrl: string,
): Promise<string | null> {
  const envUrl = getEnvProxyUrl(targetUrl);
  if (envUrl) return envUrl;

  if (!isElectronIpcAvailable()) return null;

  let origin: string;
  try {
    origin = new URL(targetUrl).origin;
  } catch {
    return null;
  }

  const now = Date.now();
  const cached = systemProxyCache.get(origin);
  if (cached && cached.expiresAt > now) {
    return cached.proxyUrl;
  }

  try {
    const resolved = await requestFromElectronMain<string | null>(
      "resolve-proxy",
      { url: targetUrl },
    );
    const proxyUrl = typeof resolved === "string" && resolved ? resolved : null;
    systemProxyCache.set(origin, {
      proxyUrl,
      expiresAt: now + SYSTEM_PROXY_CACHE_TTL_MS,
    });
    return proxyUrl;
  } catch {
    return null;
  }
}

export async function resolveProxyAgent(
  targetUrl: string,
): Promise<Dispatcher | undefined> {
  const envAgent = await getProxyAgent(targetUrl);
  if (envAgent) return envAgent;

  const proxyUrl = await resolveProxyUrl(targetUrl);
  if (!proxyUrl) return undefined;
  return proxyAgentFor(proxyUrl);
}

async function getFetchDispatcher(targetUrl: string): Promise<Dispatcher> {
  const proxy = await resolveProxyAgent(targetUrl);
  if (proxy) return proxy;
  const { Agent } = await import("undici");
  directAgent ??= new Agent({
    connect: { autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 250 },
  });
  return directAgent as unknown as Dispatcher;
}

export async function fetchWithProxy(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const { fetch: undiciFetch } = await import("undici");
  return undiciFetch(url, {
    ...init,
    dispatcher: await getFetchDispatcher(url),
  });
}
