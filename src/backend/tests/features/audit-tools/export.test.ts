import { describe, expect, it } from "vitest";
import type { PluginAuditEntry } from "../../../plugins/sdk/backend.js";
import {
  escapeCsvField,
  exportFilename,
  filtersFromQuery,
  parseHead,
  toCsvRows,
  toNdjson,
} from "../../../features/audit-tools/export.js";

const entry = (over: Partial<PluginAuditEntry> = {}): PluginAuditEntry => ({
  id: 1,
  timestamp: "2026-12-01T10:00:00.000Z",
  userId: null,
  username: "root",
  action: "login",
  resourceType: "user",
  resourceId: null,
  resourceName: null,
  success: true,
  ipAddress: null,
  userAgent: null,
  errorMessage: null,
  details: null,
  prevHash: "p",
  hash: "h",
  ...over,
});

describe("CSV", () => {
  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", " =1", "\r=1", "\n=1"])(
    "keeps %j from running as a formula",
    (value) => {
      const field = escapeCsvField(value);
      expect(field.replace(/^"/, "")).toMatch(/^'/);
      expect(field).toContain(value);
    },
  );

  it("quotes separators and leaves plain text alone", () => {
    expect(escapeCsvField('a "b", c')).toBe('"a ""b"", c"');
    expect(escapeCsvField("two\nlines")).toBe('"two\nlines"');
    expect(escapeCsvField("web-1 = up")).toBe("web-1 = up");
    expect(escapeCsvField(null)).toBe("");
    expect(escapeCsvField(false)).toBe("false");
  });

  it("writes one row per entry", () => {
    expect(toCsvRows([entry({ resourceName: "=cmd|' /C calc'!A0" })])).toBe(
      "1,2026-12-01T10:00:00.000Z,root,,login,user,,'=cmd|' /C calc'!A0,true,,,,,p,h\n",
    );
  });
});

it("NDJSON has one object per line", () => {
  const text = toNdjson([entry(), entry({ id: 2, details: "a\nb" })]);
  expect(text.trim().split("\n")).toHaveLength(2);
  expect(JSON.parse(text.trim().split("\n")[1]).details).toBe("a\nb");
});

it("names the file by time", () => {
  expect(exportFilename("ndjson", new Date("2026-12-01T10:02:03Z"))).toBe(
    "termix-audit-2026-12-01-10-02-03.ndjson",
  );
});

it("reads filters from the query, ignoring empty and repeated ones", () => {
  expect(
    filtersFromQuery({ action: "login", userId: "", success: "false" }),
  ).toEqual({
    action: "login",
    success: false,
    userId: undefined,
    resourceType: undefined,
    startDate: undefined,
    endDate: undefined,
  });
  expect(filtersFromQuery({ action: ["a", "b"] }).action).toBeUndefined();
});

it("reads a saved hash", () => {
  const hash = "a".repeat(64);
  expect(parseHead({ id: 3, hash, savedAt: "x" })).toEqual({ id: 3, hash });
  for (const bad of [
    null,
    {},
    { id: 0, hash },
    { id: 1.5, hash },
    { id: "1", hash },
    { id: 1, hash: "A" },
  ]) {
    expect(parseHead(bad)).toBeNull();
  }
});
