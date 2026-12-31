import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  buildHealthCheckCommand,
  parseChecks,
  parseDiskResult,
  storedLevel,
} from "../../../../features/host-metrics/managers/health.js";
import { type HealthCheck } from "../../../../features/host-metrics/managers/health-types.js";

const check: HealthCheck = {
  id: "d",
  name: "Inodes",
  type: "disk",
  target: "/",
  kind: "inodes",
  warn: 80,
  crit: 90,
};
const out = (stdout: string, stderr = "") => ({ stdout, stderr });
const df = (percent: string, mount = "/") =>
  `Filesystem Inodes IUsed IFree IUse% Mounted on\n/dev/sda1 100 10 90 ${percent} ${mount}\n`;

describe("disk checks", () => {
  it("are saved only with a full path and a kind", () => {
    const valid = (patch: object) =>
      parseChecks(JSON.stringify([{ ...check, ...patch }])).length === 1;
    expect(valid({})).toBe(true);
    expect(valid({ kind: "space", target: "/mnt/my disk" })).toBe(true);
    expect(valid({ target: "var" })).toBe(false);
    expect(valid({ target: "/a\nb" })).toBe(false);
    expect(valid({ kind: "status" })).toBe(false);
    expect(valid({ warn: "80" })).toBe(false);
  });

  it("quotes the path", () => {
    const command = buildHealthCheckCommand({ ...check, target: "/a'; id" });
    expect(command).toContain('exec $T df "$1" -- "$2"');
    expect(command.endsWith("sh -Pi '/a'\\''; id'")).toBe(true);
    expect(buildHealthCheckCommand({ ...check, kind: "space" })).toContain(
      "sh -P '/'",
    );
  });

  it.each([
    ["15%", "ok", true],
    ["85%", "warn", true],
    ["95%", "crit", false],
  ])("compares %s with the limits", (percent, level, ok) => {
    expect(parseDiskResult(check, out(df(percent)))).toMatchObject({
      level,
      ok,
      detail: percent,
    });
    expect(storedLevel(check, { ok, detail: percent })).toBe(level);
  });

  it("reads the inode column of macOS", () => {
    const mac = `Filesystem 512-blocks Used Available Capacity iused ifree %iused  Mounted on
/dev/disk3s1 100 10 90 10% 5 95 97%   /`;
    expect(parseDiskResult(check, out(mac))).toMatchObject({ value: 97 });
  });

  it("passes on a disk without an inode limit and fails without an answer", () => {
    expect(parseDiskResult(check, out(df("-")))).toMatchObject({
      ok: true,
      level: "ok",
    });
    expect(
      parseDiskResult(check, out("", "df: /x: No such file or directory")),
    ).toMatchObject({ ok: false, detail: "df: /x: No such file or directory" });
    expect(storedLevel(check, { ok: true, detail: "no inode limit" })).toBe(
      "ok",
    );
  });

  it.runIf(process.platform === "linux")("works with the real df", () => {
    const run = (kind: "space" | "inodes") => {
      const command = buildHealthCheckCommand({ ...check, kind });
      const result = spawnSync("sh", ["-c", command], { encoding: "utf8" });
      return parseDiskResult({ ...check, kind, crit: 101 }, result);
    };
    expect(run("space").ok).toBe(true);
    expect(run("inodes").ok).toBe(true);
  });
});
