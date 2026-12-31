import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Request } from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createCorsMiddleware,
  isCorsCredentialedOrigin,
  isCorsOriginAllowed,
  isDesktopAppOrigin,
  isPluginFrameRequest,
} from "../../http/cors-config.js";

function request(headers: Record<string, string> = {}): Request {
  return {
    headers,
    protocol: "http",
  } as unknown as Request;
}

afterEach(() => {
  delete process.env.CORS_ALLOWED_ORIGINS;
  delete process.env.ELECTRON_EMBEDDED;
});

describe("plugin frames (Origin: null)", () => {
  const at = (path: string, headers: Record<string, string> = {}) =>
    ({ headers, protocol: "http", path, url: path }) as unknown as Request;

  it("lets a frame reach plugin routes and assets, without cookies", () => {
    for (const path of ["/plugin-api/docker/x", "/plugin-assets/docker/a.js"]) {
      const req = at(path, { host: "termix.example" });
      expect(isPluginFrameRequest(req, "null"), path).toBe(true);
      expect(isCorsOriginAllowed(req, "null"), path).toBe(true);
      expect(isCorsCredentialedOrigin(req, "null"), path).toBe(false);
    }
  });

  it("keeps an opaque origin away from core routes", () => {
    process.env.CORS_ALLOWED_ORIGINS = "https://portal.example";
    const req = at("/users/me", { host: "termix.example" });
    expect(isPluginFrameRequest(req, "null")).toBe(false);
    expect(isCorsOriginAllowed(req, "null")).toBe(false);
    expect(isCorsCredentialedOrigin(req, "null")).toBe(false);
  });

  it("lets frames reach the desktop app's embedded backend", () => {
    process.env.ELECTRON_EMBEDDED = "true";
    expect(
      isCorsOriginAllowed(
        at("/plugin-api/docker/x", { host: "127.0.0.1:30001" }),
        "null",
      ),
    ).toBe(true);
    expect(
      isCorsOriginAllowed(
        at("/host/db/host", { host: "127.0.0.1:30001" }),
        "null",
      ),
    ).toBe(false);
  });
});

describe("isCorsOriginAllowed", () => {
  it("allows requests without an Origin header", () => {
    expect(isCorsOriginAllowed(request(), undefined)).toBe(true);
  });

  it("allows the externally forwarded same origin", () => {
    const req = request({
      "x-forwarded-proto": "https",
      "x-forwarded-host": "termix.example",
    });
    expect(isCorsOriginAllowed(req, "https://termix.example")).toBe(true);
  });

  it("knows no other origin when no allowlist is configured", () => {
    const req = request({ host: "termix.example" });
    expect(isCorsOriginAllowed(req, "https://anything.example")).toBe(false);
    expect(isCorsOriginAllowed(req, "https://termix.example.evil")).toBe(false);
  });

  it("allows an explicitly configured origin", () => {
    process.env.CORS_ALLOWED_ORIGINS = "https://portal.example";
    expect(isCorsOriginAllowed(request(), "https://portal.example")).toBe(true);
  });

  it("rejects an unlisted origin once an allowlist is configured", () => {
    process.env.CORS_ALLOWED_ORIGINS = "https://portal.example";
    const req = request({ host: "termix.example" });
    expect(isCorsOriginAllowed(req, "https://attacker.example")).toBe(false);
  });

  describe("embedded desktop backend", () => {
    it("rejects other websites even with no allowlist", () => {
      process.env.ELECTRON_EMBEDDED = "true";
      const req = request({ host: "127.0.0.1:30001" });
      expect(isCorsOriginAllowed(req, "https://evil.example")).toBe(false);
    });

    it("still allows the desktop app and the dev server", () => {
      process.env.ELECTRON_EMBEDDED = "true";
      const req = request({ host: "127.0.0.1:30001" });
      expect(isCorsOriginAllowed(req, "app://termix")).toBe(true);
      expect(isCorsOriginAllowed(req, "http://localhost:5173")).toBe(true);
      expect(isCorsOriginAllowed(req, undefined)).toBe(true);
    });

    it("refuses the old file:// page and look alike schemes", () => {
      process.env.ELECTRON_EMBEDDED = "true";
      const req = request({ host: "127.0.0.1:30001" });
      expect(isCorsOriginAllowed(req, "file://")).toBe(false);
      expect(isCorsOriginAllowed(req, "app://evil")).toBe(false);
      expect(isCorsOriginAllowed(req, "app://termix.evil")).toBe(false);
    });

    it("allows an explicitly configured origin", () => {
      process.env.ELECTRON_EMBEDDED = "true";
      process.env.CORS_ALLOWED_ORIGINS = "https://portal.example";
      expect(isCorsOriginAllowed(request(), "https://portal.example")).toBe(
        true,
      );
    });
  });
});

describe("isDesktopAppOrigin", () => {
  it("accepts no origin, the app and the dev server", () => {
    expect(isDesktopAppOrigin(undefined)).toBe(true);
    expect(isDesktopAppOrigin("app://termix")).toBe(true);
    expect(isDesktopAppOrigin("file://")).toBe(false);
    expect(isDesktopAppOrigin("http://127.0.0.1:5173")).toBe(true);
  });

  it("rejects websites", () => {
    expect(isDesktopAppOrigin("https://evil.example")).toBe(false);
    expect(isDesktopAppOrigin("null")).toBe(false);
  });
});

describe("createCorsMiddleware", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use(createCorsMiddleware());
    app.use((_req, res) => {
      res.json({ ok: true });
    });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });

  const ask = (origin: string | null, path = "/version", method = "GET") =>
    fetch(base + path, { method, headers: origin ? { origin } : {} });
  const corsHeaders = (res: Response) =>
    [...res.headers.keys()].filter((name) => name.startsWith("access-control"));

  it("gives an unknown origin no CORS headers", async () => {
    for (const origin of ["https://evil.example", "null"]) {
      const res = await ask(origin);
      // Not refused: it may be this server's own page behind a proxy that
      // changes Host.
      expect(res.status).toBe(200);
      expect(corsHeaders(res)).toEqual([]);
      expect(res.headers.get("vary")).toContain("Origin");

      const preflight = await ask(origin, "/version", "OPTIONS");
      expect(preflight.status).toBe(204);
      expect(corsHeaders(preflight)).toEqual([]);
    }
  });

  it("lets desktop apps of every age in with cookies", async () => {
    for (const origin of ["app://termix", "file://"]) {
      const res = await ask(origin);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("access-control-allow-credentials")).toBe("true");
      const preflight = await ask(origin, "/version", "OPTIONS");
      expect(preflight.headers.get("access-control-allow-headers")).toContain(
        "X-Electron-App",
      );
    }
  });

  it("serves the phone app, which sends no Origin", async () => {
    const res = await ask(null);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("lets plugin frames and proxied pages in without cookies", async () => {
    for (const path of ["/plugin-api/docker/x", "/plugin-assets/docker/a.js"]) {
      const res = await ask("null", path);
      expect(res.headers.get("access-control-allow-origin")).toBe("null");
      expect(res.headers.has("access-control-allow-credentials")).toBe(false);
    }
  });

  it("answers 403 to an unlisted origin once there is a list", async () => {
    process.env.CORS_ALLOWED_ORIGINS = "https://portal.example";
    const refused = await ask("https://evil.example");
    expect(refused.status).toBe(403);
    expect(corsHeaders(refused)).toEqual([]);
    const listed = await ask("https://portal.example");
    expect(listed.headers.get("access-control-allow-credentials")).toBe("true");
  });

  it("answers 403 to a website on the embedded backend", async () => {
    process.env.ELECTRON_EMBEDDED = "true";
    expect((await ask("https://evil.example")).status).toBe(403);
    expect((await ask("app://termix")).status).toBe(200);
  });
});
