import { describe, expect, it } from "vitest";
import crypto from "crypto";
import express from "express";
import request from "supertest";
import {
  API_CSP,
  APP_PERMISSIONS_POLICY,
  APP_REPORT_ONLY_CSP,
  appCsp,
  COMMON_HEADERS,
  desktopMetaCsp,
  HSTS_VALUE,
  importMapHashFromHtml,
  PLUGIN_CSP,
  securityHeadersMiddleware,
  setAppShellHeaders,
} from "../../http/security-headers.js";

function app() {
  const server = express();
  server.set("trust proxy", "loopback");
  server.use(securityHeadersMiddleware());
  server.get("/users/me", (_req, res) => res.json({ ok: true }));
  server.get("/plugin-api/demo/page", (_req, res) => res.send("page"));
  server.get("/plugin-api/demo/own-csp", (_req, res) => {
    res.setHeader("Content-Security-Policy", "default-src 'self'");
    res.send("page");
  });
  server.get("/", (_req, res) => {
    setAppShellHeaders(res);
    res.send("<html></html>");
  });
  return server;
}

describe("security headers", () => {
  it("sends the common headers on every response", async () => {
    const res = await request(app()).get("/users/me");
    for (const [name, value] of Object.entries(COMMON_HEADERS)) {
      expect(res.headers[name.toLowerCase()]).toBe(value);
    }
  });

  it("never says what the server runs on", async () => {
    for (const path of ["/users/me", "/plugin-api/demo/page", "/"]) {
      const res = await request(app()).get(path);
      expect(res.headers["x-powered-by"]).toBeUndefined();
    }
  });

  it("locks core API responses down", async () => {
    const res = await request(app()).get("/users/me");
    expect(res.headers["content-security-policy"]).toBe(API_CSP);
    expect(res.headers["x-frame-options"]).toBe("DENY");
  });

  it("serves the app shell with its policy and no inline scripts", async () => {
    const res = await request(app()).get("/");
    const csp = res.headers["content-security-policy"];
    expect(csp).toBe(appCsp());
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval';");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("style-src 'self';");
    expect(csp).not.toContain("'unsafe-inline'");
  });

  it("reports script sinks that got a plain string, without blocking", async () => {
    const res = await request(app()).get("/");
    expect(res.headers["content-security-policy-report-only"]).toBe(
      APP_REPORT_ONLY_CSP,
    );
    expect(res.headers["content-security-policy"]).not.toContain("trusted");
    const api = await request(app()).get("/users/me");
    expect(api.headers["content-security-policy-report-only"]).toBeUndefined();
  });

  it("gives plugin routes a default they can replace", async () => {
    const plain = await request(app()).get("/plugin-api/demo/page");
    expect(plain.headers["content-security-policy"]).toBe(PLUGIN_CSP);
    expect(plain.headers["x-frame-options"]).toBeUndefined();
    expect(plain.headers["content-security-policy"]).toContain(
      "frame-ancestors 'self'",
    );

    const own = await request(app()).get("/plugin-api/demo/own-csp");
    expect(own.headers["content-security-policy"]).toBe("default-src 'self'");
  });

  it("gives built-in feature routes the core API policy", async () => {
    const server = express();
    server.use(securityHeadersMiddleware((id) => id === "file-manager"));
    server.get("/plugin-api/:id/x", (_req, res) => res.send("<script>"));
    for (const path of [
      "/plugin-api/file-manager/x",
      "/plugin-api/file%2Dmanager/x",
    ]) {
      const res = await request(server).get(path);
      expect(res.headers["content-security-policy"], path).toBe(API_CSP);
      expect(res.headers["x-frame-options"], path).toBe("DENY");
    }
    const other = await request(server).get("/plugin-api/demo/x");
    expect(other.headers["content-security-policy"]).toBe(PLUGIN_CSP);
  });

  it("sends HSTS only over HTTPS", async () => {
    const plain = await request(app()).get("/users/me");
    expect(plain.headers["strict-transport-security"]).toBeUndefined();

    const proxied = await request(app())
      .get("/users/me")
      .set("X-Forwarded-Proto", "https");
    expect(proxied.headers["strict-transport-security"]).toBe(HSTS_VALUE);
  });

  it("sends Cross-Origin-Opener-Policy only over HTTPS or loopback", async () => {
    const plain = await request(app())
      .get("/users/me")
      .set("Host", "termix.lan:8080");
    expect(plain.headers["cross-origin-opener-policy"]).toBeUndefined();

    const loopback = await request(app())
      .get("/users/me")
      .set("Host", "localhost:8080");
    expect(loopback.headers["cross-origin-opener-policy"]).toBe("same-origin");

    const proxied = await request(app())
      .get("/users/me")
      .set("X-Forwarded-Proto", "https");
    expect(proxied.headers["cross-origin-opener-policy"]).toBe("same-origin");
  });

  it("hashes the inline import map the way the browser does", () => {
    const map = '{"imports":{"react":"./shared/react.js"}}';
    const html = `<head><script type="importmap">${map}</script></head>`;
    const digest = crypto.createHash("sha256").update(map).digest("base64");
    expect(importMapHashFromHtml(html)).toBe(`'sha256-${digest}'`);
    expect(importMapHashFromHtml("<head></head>")).toBeNull();
  });

  it("gives the desktop meta policy the local backend and no frame-ancestors", () => {
    const meta = desktopMetaCsp();
    expect(meta).toMatch(/script-src [^;]*http:\/\/localhost:\*/);
    expect(meta).not.toContain("sha256-");
    expect(meta).not.toContain("'unsafe-inline'");
    // Ignored in a meta tag, and the header policy carries it.
    expect(meta).not.toContain("frame-ancestors");
    expect(meta).toContain("object-src 'none'");
  });
});

describe("the microphone", () => {
  it("is for the app's own page and nothing else", async () => {
    const page = await request(app()).get("/");
    const own = page.headers["permissions-policy"];
    expect(own).toBe(APP_PERMISSIONS_POLICY);
    expect(own).toContain("microphone=(self)");
    expect(own).toContain("camera=()");
    for (const path of ["/users/me", "/plugin-api/demo/page"]) {
      const res = await request(app()).get(path);
      expect(res.headers["permissions-policy"], path).toContain(
        "microphone=()",
      );
    }
  });
});
