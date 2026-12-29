import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../logging/logger.js", () => ({
  systemLogger: { warn: vi.fn(), error: vi.fn() },
  databaseLogger: { warn: vi.fn() },
  redactData: (value: unknown) => value,
}));
vi.mock("../../jobs/jobs.js", () => ({
  jobs: { counts: () => ({ running: 2, failed: 1 }) },
}));
const build = vi.hoisted(() => ({ version: "27.1.0" as string | null }));
vi.mock("../../utils/app-version.js", () => ({
  getLocalVersion: () => build.version,
}));
vi.mock("../../database/db/dialect.js", () => ({
  resolveDatabaseDialect: () => "sqlite",
}));

import {
  countAlert,
  countSessions,
  metricsOn,
  observeQuery,
  observeRequest,
  resetMetricsForTests,
  socketOpened,
} from "../../metrics/registry.js";
import {
  countRequests,
  loopDelaySeconds,
  metricsAccess,
  registerMetricsRoute,
} from "../../metrics/routes.js";

const TOKEN = "a-long-enough-token";
const ENV = [
  "METRICS_TOKEN",
  "METRICS_TOKEN_FILE",
  "METRICS_ALLOWED_ADDRESSES",
];

beforeEach(() => resetMetricsForTests());
afterEach(() => ENV.forEach((name) => delete process.env[name]));

/** Each line a comment or a sample, as the text format wants. */
function assertPrometheus(text: string) {
  expect(text.endsWith("\n")).toBe(true);
  const sample =
    /^[a-zA-Z_:][a-zA-Z0-9_:]*(\{([a-zA-Z_]\w*="(\\.|[^"\\\n])*",?)*\})? -?(\d+(\.\d+)?(e[+-]?\d+)?|\+Inf)$/;
  const typed = new Set<string>();
  for (const line of text.trimEnd().split("\n")) {
    if (line.startsWith("# TYPE ")) {
      const name = line.split(" ")[2];
      expect(typed.has(name), `${name} declared twice`).toBe(false);
      typed.add(name);
      continue;
    }
    if (line.startsWith("# HELP ")) continue;
    expect(line).toMatch(sample);
    const name = line.split(/[{ ]/)[0];
    expect(
      typed.has(name) || typed.has(name.replace(/_(bucket|sum|count)$/, "")),
      `${name} has no TYPE`,
    ).toBe(true);
  }
}

async function serve() {
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(countRequests());
  registerMetricsRoute(app);
  const hosts = express.Router();
  hosts.get("/db/host/:id", (_req, res) => res.json({}));
  app.use("/host", hosts);
  const server = await new Promise<import("node:http").Server>((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    get: (route: string, headers: Record<string, string> = {}) =>
      fetch(base + route, { headers }),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

describe("who may read metrics", () => {
  it("is off by default", async () => {
    expect(metricsOn({})).toBe(false);
    expect(metricsAccess({})).toBeNull();
    const app = await serve();
    expect((await app.get("/metrics")).status).toBe(404);
    await app.close();
  });

  it("stays off when the setup would not protect it", () => {
    expect(metricsAccess({ METRICS_TOKEN: "short" })).toBeNull();
    expect(
      metricsAccess({ METRICS_ALLOWED_ADDRESSES: "my-server" }),
    ).toBeNull();
    expect(metricsAccess({ METRICS_TOKEN_FILE: "/nowhere/token" })).toBeNull();
  });

  it("reads the token from a file", () => {
    const file = path.join(os.tmpdir(), `metrics-token-${process.pid}`);
    fs.writeFileSync(file, `${TOKEN}\n`);
    expect(metricsAccess({ METRICS_TOKEN_FILE: file })).toEqual({
      token: TOKEN,
      addresses: null,
    });
    fs.rmSync(file);
  });

  it("wants the token when one is set", async () => {
    process.env.METRICS_TOKEN = TOKEN;
    const app = await serve();
    expect((await app.get("/metrics")).status).toBe(401);
    expect(
      (await app.get("/metrics", { Authorization: "Bearer wrong-token-here" }))
        .status,
    ).toBe(401);
    const ok = await app.get("/metrics", {
      Authorization: `Bearer ${TOKEN}`,
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/plain");
    expect(ok.headers.get("content-type")).toContain("version=0.0.4");
    await app.close();
  });

  it("still answers when the version can't be read", async () => {
    process.env.METRICS_TOKEN = TOKEN;
    build.version = null;
    const server = await serve();
    const answer = await server.get("/metrics", {
      Authorization: `Bearer ${TOKEN}`,
    });
    build.version = "27.1.0";
    expect(answer.status).toBe(200);
    expect(await answer.text()).toContain('version="unknown"');
    await server.close();
  });

  it("refuses addresses off the list, and checks both when both are set", async () => {
    process.env.METRICS_ALLOWED_ADDRESSES = "10.0.0.0/8";
    let app = await serve();
    expect((await app.get("/metrics")).status).toBe(403);
    expect(
      (await app.get("/metrics", { "X-Forwarded-For": "10.1.2.3" })).status,
    ).toBe(200);
    await app.close();

    process.env.METRICS_TOKEN = TOKEN;
    app = await serve();
    expect(
      (await app.get("/metrics", { "X-Forwarded-For": "10.1.2.3" })).status,
    ).toBe(401);
    await app.close();
  });
});

describe("what metrics say", () => {
  it("is valid text with routes by pattern and no ids", async () => {
    process.env.METRICS_ALLOWED_ADDRESSES = "127.0.0.1";
    const app = await serve();
    await app.get("/host/db/host/4711");
    await app.get("/nothing/here");
    countSessions("ssh_terminal", () => 3);
    const closed = socketOpened("serial");
    socketOpened("serial");
    closed();
    closed();
    countAlert("email", true);
    countAlert("email", false);
    observeQuery("  SELECT 1", 0.001);
    observeQuery("insert into x values (?)", 3);

    const text = await (await app.get("/metrics")).text();
    assertPrometheus(text);
    expect(text).toContain('termix_open_sessions{type="ssh_terminal"} 3');
    expect(text).toContain('termix_open_websockets{feature="serial"} 1');
    expect(text).toContain('termix_jobs{state="running"} 2');
    expect(text).toContain(
      'termix_alerts_sent_total{channel="email",result="failed"} 1',
    );
    expect(text).toContain(
      'termix_http_requests_total{method="GET",route="/host/db/host/:id",status="2xx"} 1',
    );
    expect(text).toContain('route="unmatched",status="4xx"');
    expect(text).toContain(
      'termix_database_query_duration_seconds_count{kind="write"} 1',
    );
    expect(text).toContain("process_resident_memory_bytes ");
    expect(text).toContain("nodejs_eventloop_lag_p99_seconds ");
    expect(text).not.toContain("4711");
    await app.close();
  });

  it("leaves the sample interval out of the event loop delay", () => {
    expect(loopDelaySeconds(21_000_000)).toBeCloseTo(0.001);
    expect(loopDelaySeconds(19_000_000)).toBe(0);
    expect(loopDelaySeconds(Number.NaN)).toBe(0);
  });

  it("escapes labels and caps how many there can be", async () => {
    process.env.METRICS_TOKEN = TOKEN;
    for (let i = 0; i < 3100; i++) observeRequest("GET", `/r${i}`, 200, 0.01);
    observeRequest("GET", 'a"b\\c', 200, 0.01);
    const app = await serve();
    const text = await (
      await app.get("/metrics", { Authorization: `Bearer ${TOKEN}` })
    ).text();
    assertPrometheus(text);
    expect(text).toContain('route="other"');
    expect(text).not.toContain('route="/r3050"');
    await app.close();
  });
});
