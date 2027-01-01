import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import { parseFeed, type FeedItem } from "./feed-parse.js";
import {
  readBodyLimited as readBufferLimited,
  readTextLimited,
} from "../../utils/read-limited.js";
import { ExpiringMap } from "../../utils/expiring-map.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { isPrivateRefusal } from "../../network/safe-outbound-fetch.js";

const FETCH_TIMEOUT_MS = 8000;
const FAVICON_RETRY_MS = 10 * 60 * 1000;
const MAX_FAVICON_BYTES = 512 * 1024;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_CACHE_TTL_SECONDS = 24 * 60 * 60;
/** The widgets tell the user to have the host allowed. */
const PRIVATE_ADDRESS = {
  error: "This address is private",
  code: "private_address",
};

/**
 * The favicon, RSS, ping and proxy routes all make outbound requests. Every
 * one goes through ctx.fetch, which keeps the existing safe-outbound rules
 * (http/https only, no embedded credentials, DNS pinned, private and
 * loopback addresses refused).
 */
export function registerOutboundRoutes(
  router: Router,
  ctx: FeatureContext,
): void {
  const faviconCache = new ExpiringMap<{ data: Buffer; contentType: string }>(
    24 * 60 * 60 * 1000,
    100,
  );
  const faviconFailures = new ExpiringMap<true>(FAVICON_RETRY_MS, 200);
  const rssCache = new ExpiringMap<FeedItem[]>(15 * 60 * 1000, 50);
  // These two are kept for as long as each request asks.
  const pingCache = new ExpiringMap<{
    ok: boolean;
    statusCode: number | null;
    latencyMs: number;
  }>(30_000, 200);
  const proxyCache = new ExpiringMap<{ data: unknown }>(60_000, 50);

  const privateRequestOptions = async (url: string) => {
    const settings = await ctx.settings.getAll("admin");
    const raw = settings.privateEndpoints;
    const allowPrivateHosts =
      typeof raw === "string"
        ? [
            ...new Set(
              raw
                .split(/[\r\n,]+/)
                .map((host) => host.trim().toLowerCase())
                .filter((host) => /^[a-z0-9._:-]+$/.test(host)),
            ),
          ]
        : [];
    const hostname = new URL(url).hostname
      .replace(/^\[|\]$/g, "")
      .toLowerCase();
    const ca = settings.privateCertificateAuthority;
    return {
      allowPrivateHosts,
      ...(allowPrivateHosts.includes(hostname) &&
      typeof ca === "string" &&
      ca.trim()
        ? { tls: { ca: ca.trim() } }
        : {}),
    };
  };

  /**
   * @openapi
   * /plugin-api/homepage/favicon:
   *   get:
   *     summary: Proxy favicon fetch
   *     description: Fetches and caches a site favicon server-side to avoid CORS issues.
   *     tags:
   *       - Homepage
   *     parameters:
   *       - in: query
   *         name: url
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Favicon image.
   *       400:
   *         description: Invalid URL.
   *       404:
   *         description: The site has no icon, or it could not be fetched.
   */
  router.get("/favicon", async (req: Request, res: Response) => {
    const rawUrl = req.query.url as string;
    if (!rawUrl) return res.status(400).json({ error: "url is required" });

    let domain: string;
    try {
      domain = new URL(rawUrl).hostname;
    } catch {
      return res.status(400).json({ error: "Invalid URL" });
    }

    const cached = faviconCache.get(domain);
    if (cached) {
      res.setHeader("Content-Type", cached.contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(cached.data);
    }

    const noIcon = (maxAgeS: number) =>
      res
        .setHeader("Cache-Control", `private, max-age=${maxAgeS}`)
        .status(404)
        .json({ error: "The site has no icon" });
    if (faviconFailures.get(domain)) return noIcon(FAVICON_RETRY_MS / 1000);

    const faviconUrl = `https://www.google.com/s2/favicons?sz=64&domain_url=${encodeURIComponent(domain)}`;

    try {
      const response = await ctx.fetch(faviconUrl, {
        timeoutMs: FETCH_TIMEOUT_MS,
      });
      if (response.status === 404) {
        return noIcon(3600);
      }
      if (!response.ok)
        throw new Error(`Favicon fetch failed: ${response.status}`);
      const data = await readBufferLimited(response, MAX_FAVICON_BYTES);
      const contentType =
        response.headers.get("content-type") || "image/x-icon";

      faviconCache.set(domain, { data, contentType });
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.send(data);
    } catch {
      // Without internet every icon fails, so each is tried only now and then.
      ctx.log.warn(`Failed to fetch favicon for ${domain}`);
      faviconFailures.set(domain, true);
      noIcon(FAVICON_RETRY_MS / 1000);
    }
  });

  /**
   * @openapi
   * /plugin-api/homepage/rss:
   *   get:
   *     summary: Proxy and parse an RSS/Atom feed
   *     tags:
   *       - Homepage
   *     parameters:
   *       - in: query
   *         name: url
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: max
   *         schema:
   *           type: integer
   *           default: 10
   *     responses:
   *       200:
   *         description: Array of feed items.
   *       400:
   *         description: Invalid or missing URL, or a private address that is not allowed (code private_address).
   *       500:
   *         description: Failed to fetch or parse the feed.
   */
  router.get("/rss", async (req: Request, res: Response) => {
    const feedUrl = req.query.url as string;
    const max = Math.min(50, Math.max(1, Number(req.query.max) || 10));

    if (!feedUrl) return res.status(400).json({ error: "url is required" });
    try {
      new URL(feedUrl);
    } catch {
      return res.status(400).json({ error: "Invalid URL" });
    }

    const cached = rssCache.get(feedUrl);
    if (cached) {
      return res.json(cached.slice(0, max));
    }

    try {
      // A feed on the LAN works when its host is on the admin private list.
      const response = await ctx.fetch(feedUrl, {
        ...(await privateRequestOptions(feedUrl)),
        timeoutMs: FETCH_TIMEOUT_MS,
      });
      if (!response.ok) throw new Error(`RSS fetch failed: ${response.status}`);
      const xml = await readTextLimited(response, MAX_RESPONSE_BYTES);
      const items = parseFeed(xml, feedUrl);

      rssCache.set(feedUrl, items);

      res.json(items.slice(0, max));
    } catch (err) {
      ctx.log.warn(`Failed to fetch RSS feed ${feedUrl}`);
      if (isPrivateRefusal(err)) return res.status(400).json(PRIVATE_ADDRESS);
      res.status(500).json({ error: "Failed to fetch feed" });
    }
  });

  /**
   * @openapi
   * /plugin-api/homepage/ping:
   *   get:
   *     summary: Check the HTTP reachability and latency of a URL
   *     tags:
   *       - Homepage
   *     parameters:
   *       - in: query
   *         name: url
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: ttl
   *         schema:
   *           type: integer
   *           description: Cache TTL in seconds (min 10)
   *     responses:
   *       200:
   *         description: Ping result with ok, statusCode and latencyMs.
   *       400:
   *         description: Invalid or missing URL.
   */
  router.get("/ping", async (req: Request, res: Response) => {
    let targetUrl = req.query.url as string;
    const ttl =
      Math.min(
        MAX_CACHE_TTL_SECONDS,
        Math.max(10, Number(req.query.ttl) || 30),
      ) * 1000;

    if (!targetUrl) return res.status(400).json({ error: "url is required" });
    if (!/^https?:\/\//i.test(targetUrl)) targetUrl = `https://${targetUrl}`;
    try {
      new URL(targetUrl);
    } catch {
      return res.status(400).json({ error: "Invalid URL" });
    }

    const requestOptions = await privateRequestOptions(targetUrl);
    const cacheKey = JSON.stringify([targetUrl, requestOptions]);
    const cached = pingCache.get(cacheKey);
    if (cached) return res.json(cached);

    const requestStatus = async (
      url: string,
      method: "HEAD" | "GET",
    ): Promise<number | null> => {
      const response = await ctx.fetch(url, {
        ...requestOptions,
        method,
        redirect: "manual",
        timeoutMs: FETCH_TIMEOUT_MS,
      });
      await response.body?.cancel().catch(() => {});
      return response.status ?? null;
    };

    const start = performance.now();
    try {
      let code = await requestStatus(targetUrl, "HEAD");
      if (code === 405) {
        code = await requestStatus(targetUrl, "GET");
      }
      const result = {
        ok: code !== null && (code < 400 || code === 401 || code === 403),
        statusCode: code,
        latencyMs: Math.round(performance.now() - start),
      };
      pingCache.set(cacheKey, result, { ttlMs: ttl });
      res.json(result);
    } catch (err) {
      // An unreachable site is a down result, not a server error.
      ctx.log.debug(`Ping failed for ${targetUrl}: ${String(err)}`);
      const result = {
        ok: false,
        statusCode: null,
        latencyMs: Math.round(performance.now() - start),
      };
      pingCache.set(cacheKey, result, { ttlMs: ttl });
      res.json(result);
    }
  });

  /**
   * @openapi
   * /plugin-api/homepage/proxy:
   *   get:
   *     summary: Proxy a JSON API URL and return the parsed response
   *     tags:
   *       - Homepage
   *     parameters:
   *       - in: query
   *         name: url
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: ttl
   *         schema:
   *           type: integer
   *           description: Cache TTL in seconds (min 10, default 60)
   *     responses:
   *       200:
   *         description: The JSON body returned by the target URL.
   *       400:
   *         description: Invalid or missing URL, non-JSON response, or a private address that is not allowed (code private_address).
   *       500:
   *         description: Failed to fetch the target URL.
   */
  router.get("/proxy", async (req: Request, res: Response) => {
    const targetUrl = req.query.url as string;
    const ttl =
      Math.min(
        MAX_CACHE_TTL_SECONDS,
        Math.max(10, Number(req.query.ttl) || 60),
      ) * 1000;

    if (!targetUrl) return res.status(400).json({ error: "url is required" });
    try {
      new URL(targetUrl);
    } catch {
      return res.status(400).json({ error: "Invalid URL" });
    }

    const requestOptions = await privateRequestOptions(targetUrl);
    const cacheKey = JSON.stringify([targetUrl, requestOptions]);
    const cached = proxyCache.get(cacheKey);
    if (cached) {
      return res.json(cached.data);
    }

    try {
      const response = await ctx.fetch(targetUrl, {
        ...requestOptions,
        timeoutMs: FETCH_TIMEOUT_MS,
      });
      if (!response.ok)
        throw new Error(`Proxy fetch failed: ${response.status}`);
      const text = await readTextLimited(response, MAX_RESPONSE_BYTES);
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error("Response is not valid JSON");
      }

      proxyCache.set(cacheKey, { data }, { ttlMs: ttl });
      res.json(data);
    } catch (err) {
      const msg = getErrorMessage(err);
      ctx.log.warn(`Proxy fetch failed for ${targetUrl}: ${msg}`);
      if (isPrivateRefusal(err)) return res.status(400).json(PRIVATE_ADDRESS);
      if (msg.includes("not valid JSON")) {
        return res.status(400).json({ error: "Response is not valid JSON" });
      }
      res.status(500).json({ error: "Failed to fetch URL" });
    }
  });
}
