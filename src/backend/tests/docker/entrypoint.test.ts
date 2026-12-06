import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const entrypoint = path.resolve(__dirname, "../../../../docker/entrypoint.sh");

/** The chown_data function from the entrypoint, as written there. */
function chownDataFunction(): string {
  const text = fs.readFileSync(entrypoint, "utf8");
  const match = /^chown_data\(\) \{\n[\s\S]*?\n\}\n/m.exec(text);
  if (!match) throw new Error("chown_data not found in entrypoint.sh");
  return match[0];
}

describe.skipIf(process.platform === "win32")("entrypoint chown_data", () => {
  let dir = "";

  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("leaves every plugin's data folder alone", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "entrypoint-"));
    const data = path.join(dir, "data");
    const bin = path.join(dir, "bin");
    const log = path.join(dir, "chown.log");
    fs.mkdirSync(path.join(data, "plugin-data", "rec", "nested"), {
      recursive: true,
    });
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(data, "db.sqlite"), "");
    fs.writeFileSync(path.join(data, "plugin-data", "rec", "a.txt"), "");
    fs.writeFileSync(
      path.join(data, "plugin-data", "rec", "nested", "b.txt"),
      "",
    );
    fs.symlinkSync("/etc", path.join(data, "outside"));
    // A stand-in chown that only writes down what it was asked to change.
    fs.writeFileSync(
      path.join(bin, "chown"),
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> "${log}"; done\n`,
      { mode: 0o755 },
    );

    execFileSync(
      "sh",
      ["-c", `${chownDataFunction()}chown_data node:node "$1"`, "sh", data],
      { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
    );

    const args = fs.readFileSync(log, "utf8").trim().split("\n");
    expect(args).toContain("-h");
    expect(args).toContain("node:node");
    expect(args).toContain(data);
    expect(args).toContain(path.join(data, "db.sqlite"));
    expect(args).toContain(path.join(data, "outside"));
    expect(args).toContain(path.join(data, "plugin-data"));
    expect(
      args.filter((arg) =>
        arg.startsWith(path.join(data, "plugin-data") + path.sep),
      ),
    ).toEqual([]);
  });
});
