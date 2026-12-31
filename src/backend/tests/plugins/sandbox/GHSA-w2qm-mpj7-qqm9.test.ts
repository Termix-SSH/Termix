/**
 * A page a plugin's own route answers never runs on Termix's origin, and the
 * answer can't carry headers that act on the whole site.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough } from "node:stream";

import express from "express";
import { afterEach, describe, expect, it } from "vitest";

import { securityHeadersMiddleware } from "../../../http/security-headers.js";
import type { BridgeCore } from "../../../plugins/sandbox/bridge-core.js";
import { dispatchHttp } from "../../../plugins/sandbox/calls/http.js";
import { PLUGIN_PAGE_SANDBOX } from "../../../plugins/sandbox/http-headers.js";

let server: http.Server | undefined;
afterEach(
  () => new Promise((done) => server?.close(() => done(null)) ?? done(null)),
);

type Head = { status?: number; headers?: Record<string, unknown> };

/** Answers one request the way a plugin process does, and returns the headers. */
async function answer(head: Head | null, body = "<script>1</script>") {
  const out = new PassThrough({ objectMode: true });
  const endpoint = {
    openStream: () => out,
    callWithToken: async () => {
      if (head) out.write({ h: { status: 200, headers: {}, ...head } });
      out.end(Buffer.from(body));
      return {};
    },
  };
  const bridge = {
    pluginId: "sample",
    closed: false,
    manifest: { capabilities: [] },
    ctx: { http: { baseUrl: () => "" } },
    endpoint,
    liveRequests: new Map(),
    touch: () => {},
    mintForCurrentActor: () => "token",
    releaseLater: () => {},
  } as unknown as BridgeCore;

  const app = express();
  app.use(securityHeadersMiddleware());
  app.use((req, res, next) => void dispatchHttp(bridge, req, res, next));
  server = app.listen(0, "127.0.0.1");
  await new Promise((done) => server!.once("listening", () => done(null)));
  const { port } = server.address() as AddressInfo;
  const res = await fetch(`http://127.0.0.1:${port}/plugin-api/sample/page`);
  expect(await res.text()).toBe(body);
  return res.headers;
}

const html = { "Content-Type": "text/html" };

describe("GHSA-w2qm-mpj7-qqm9", () => {
  it("puts a page in an origin of its own", async () => {
    const csp = (await answer({ headers: html })).get(
      "content-security-policy",
    )!;
    expect(csp).toContain(PLUGIN_PAGE_SANDBOX);
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).not.toContain("allow-same-origin");
  });

  it("keeps the sandbox beside the plugin's own policy", async () => {
    const own = "sandbox allow-scripts allow-same-origin";
    const csp = (
      await answer({ headers: { ...html, "content-security-policy": own } })
    ).get("content-security-policy");
    expect(csp).toBe(`${own}, ${PLUGIN_PAGE_SANDBOX}`);
  });

  it("covers an answer without a head and one with two types", async () => {
    expect((await answer(null)).get("content-security-policy")).toContain(
      PLUGIN_PAGE_SANDBOX,
    );
    await new Promise((done) => server!.close(() => done(null)));
    const mixed = { "Content-Type": "application/pdf; , text/html" };
    expect(
      (await answer({ headers: mixed })).get("content-security-policy"),
    ).toContain(PLUGIN_PAGE_SANDBOX);
  });

  it("leaves a PDF alone, which browsers don't draw in a sandbox", async () => {
    const headers = await answer({
      headers: { "Content-Type": "application/pdf" },
    });
    expect(headers.get("content-security-policy")).not.toContain("sandbox");
  });

  it("drops headers that act on the whole site", async () => {
    const headers = await answer({
      headers: {
        ...html,
        "Clear-Site-Data": '"*"',
        "Strict-Transport-Security": "max-age=1; includeSubDomains",
        "Service-Worker-Allowed": "/",
        NEL: "{}",
        "Report-To": "{}",
        "Alt-Svc": 'h3="evil.example:443"',
        "X-Sample": "kept",
      },
    });
    for (const name of [
      "clear-site-data",
      "strict-transport-security",
      "service-worker-allowed",
      "nel",
      "report-to",
      "alt-svc",
    ]) {
      expect(headers.get(name)).toBeNull();
    }
    expect(headers.get("x-sample")).toBe("kept");
  });
});
