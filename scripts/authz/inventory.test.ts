import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanCore } from "./lib/inventory.mjs";

const coreDir = path.resolve(__dirname, "../..");

describe("core route scan", () => {
  const { rows, unresolved } = scanCore(coreDir);
  const table = JSON.parse(
    fs.readFileSync(path.join(coreDir, "authz.json"), "utf8"),
  ).routes as Record<string, unknown>;
  const syncRows = rows.filter((row) =>
    String(row.file ?? "").startsWith("src/backend/features/sync/"),
  );

  it("puts the sync protocol on /sync, where core forwards it", () => {
    const paths = syncRows.map((row) => `${row.method} ${row.path}`);
    expect(paths).toContain("GET /sync/v2/info");
    expect(paths).toContain("POST /sync/v2/push");
    expect(paths.some((p) => p.includes("/plugin-api/sync/v2"))).toBe(false);
    expect(paths).toContain("GET /plugin-api/sync/link/status");
  });

  it("has an authz entry for every sync route", () => {
    const missing = syncRows
      .map((row) => `${row.method} ${row.path}`)
      .filter((key) => !(key in table));
    expect(missing).toEqual([]);
    expect(unresolved.filter((route) => route.includes("sync"))).toEqual([]);
  });
});

describe("core route scan, every route", () => {
  const { rows, unresolved } = scanCore(coreDir);
  const table = JSON.parse(
    fs.readFileSync(path.join(coreDir, "authz.json"), "utf8"),
  ).routes as Record<string, unknown>;
  const normal = (key: string) => key.replace(/:[^/]+/g, ":p");
  const listed = new Set(Object.keys(table).map(normal));

  it("finds where every route is mounted", () => {
    expect(unresolved).toEqual([]);
  });

  it("has an authz entry for every route it finds", () => {
    const missing = rows
      .map((row) => `${row.method} ${row.path}`)
      .filter((key) => !listed.has(normal(key)));
    expect([...new Set(missing)]).toEqual([]);
  });
});
