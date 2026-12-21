/**
 * File names with quotes, newlines, leading dashes, unicode and great length
 * stay one literal path in every shell command the file manager builds, and
 * links that point outside a folder are refused.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildDeleteCommand,
  buildTransferCommand,
} from "../../../features/file-manager/operation-commands.js";
import { folderArchiveCommand } from "../../../features/file-manager/folder-download.js";
import { buildLinkGuardCommand } from "../../../features/file-manager/upload-guard.js";
import { isUsableDirectEndpoint } from "../../../features/file-manager/direct-transfer-routing.js";
import { shellQuote } from "../../../../types/shell-quote.js";

const HOSTILE = [
  "it's",
  'say "hi"',
  "line\nbreak",
  "-rf",
  "--help",
  "$(touch pwned)",
  "`touch pwned`",
  "a;touch pwned",
  "日本語 ファイル",
  "emoji 🚀",
  "x".repeat(200),
];

function hasSh(): boolean {
  try {
    execFileSync("sh", ["-c", "true"]);
    return true;
  } catch {
    return false;
  }
}

const sh = (command: string, cwd: string) =>
  execFileSync("sh", ["-c", command], { cwd, encoding: "utf8" });

let dir = "";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fm-hostile-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!hasSh())("hostile file names", () => {
  it.each(HOSTILE)("quotes %j as one argument", (name) => {
    const out = sh(`printf '%s' ${shellQuote(name)}`, dir);
    expect(out).toBe(name);
  });

  it.each(HOSTILE)("copies, moves and deletes %j and nothing else", (name) => {
    const source = path.join(dir, name);
    fs.writeFileSync(source, "data");
    const copy = path.join(dir, `${name}.copy`);
    expect(
      sh(buildTransferCommand("copy", source, copy, false), dir),
    ).toContain("COPY_SUCCESS");
    expect(fs.readFileSync(copy, "utf8")).toBe("data");

    const moved = path.join(dir, `${name}.moved`);
    expect(sh(buildTransferCommand("move", copy, moved, false), dir)).toContain(
      "SUCCESS",
    );
    expect(fs.existsSync(copy)).toBe(false);

    expect(
      sh(buildDeleteCommand(moved, false).commandWithSuccess, dir),
    ).toContain("SUCCESS");
    expect(fs.existsSync(moved)).toBe(false);
    expect(fs.existsSync(source)).toBe(true);
    expect(fs.existsSync(path.join(dir, "pwned"))).toBe(false);
  });

  it("deletes a relative name that starts with a dash as a file", () => {
    fs.writeFileSync(path.join(dir, "-rf"), "data");
    fs.mkdirSync(path.join(dir, "keep"));
    sh(buildDeleteCommand("-rf", false).command, dir);
    expect(fs.existsSync(path.join(dir, "-rf"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "keep"))).toBe(true);
  });

  it.each(["-rf", "it's", "$(touch pwned)", "line\nbreak"])(
    "archives the folder %j by name",
    (name) => {
      fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, name, "file.txt"), "inside");
      const tarball = execFileSync(
        "sh",
        ["-c", folderArchiveCommand(path.join(dir, name), "tar.gz")],
        { cwd: dir },
      );
      expect(tarball.length).toBeGreaterThan(0);
      fs.writeFileSync(path.join(dir, "out.tgz"), tarball);
      const listed = execFileSync("tar", ["-tzf", "out.tgz"], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(listed).toContain("file.txt");
      expect(fs.existsSync(path.join(dir, "pwned"))).toBe(false);
    },
  );

  it("refuses an upload through a link that points outside the folder", () => {
    const root = path.join(dir, "uploads");
    const outside = path.join(dir, "outside");
    fs.mkdirSync(root);
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(root, "escape"));
    const target = path.join(root, "escape", "file.txt");
    expect(() =>
      execFileSync(
        "sh",
        ["-c", `${buildLinkGuardCommand(root, target, "file")}echo ok`],
        { cwd: dir, stdio: "pipe" },
      ),
    ).toThrow();
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it("refuses an upload path that climbs out of the folder", () => {
    const root = path.join(dir, "uploads");
    fs.mkdirSync(root);
    const command = buildLinkGuardCommand(
      root,
      path.join(root, "..", "outside.txt"),
      "file",
    );
    expect(() =>
      execFileSync("sh", ["-c", `${command}echo ok`], { stdio: "pipe" }),
    ).toThrow();
  });
});

describe("direct host to host copies", () => {
  const ok = { host: "10.0.0.2", port: 22, username: "deploy" };

  it("accepts a plain host and user", () => {
    expect(isUsableDirectEndpoint(ok)).toBe(true);
    expect(isUsableDirectEndpoint({ ...ok, host: "fd00::2" })).toBe(true);
    expect(isUsableDirectEndpoint({ ...ok, username: "me@corp" })).toBe(true);
  });

  it.each([
    { username: "-oProxyCommand=touch pwned" },
    { username: "a b" },
    { username: "a\nb" },
    { username: "" },
    { host: "-oProxyCommand=x" },
    { host: "host;id" },
    { host: "a b" },
    { port: 0 },
    { port: 70000 },
    { port: 22.5 },
  ])("falls back to the relay for %j", (change) => {
    expect(isUsableDirectEndpoint({ ...ok, ...change })).toBe(false);
  });
});
