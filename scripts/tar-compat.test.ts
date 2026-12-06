import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as tar from "tar";
import compat from "../vendor/tar-compat/index.cjs";

const cleanups: Array<() => void> = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-tar-compat-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

/** A gzipped tar like the Node headers tarball: one top folder. */
function headersArchive(): Buffer {
  const src = tempDir();
  fs.mkdirSync(path.join(src, "node-v1", "include", "node"), {
    recursive: true,
  });
  fs.writeFileSync(path.join(src, "node-v1", "include", "node", "node.h"), "x");
  const file = path.join(src, "headers.tar.gz");
  tar.createSync({ gzip: true, file, cwd: src }, ["node-v1"]);
  return fs.readFileSync(file);
}

describe("vendor tar-compat", () => {
  it("extracts at the end of a stream pipeline, as node-gyp calls it", async () => {
    const out = tempDir();
    const seen: string[] = [];
    await pipeline(
      Readable.from([headersArchive()]),
      compat.extract({
        strip: 1,
        cwd: out,
        filter: (p: string) => {
          seen.push(p);
          return true;
        },
      }),
    );
    expect(fs.readFileSync(path.join(out, "include/node/node.h"), "utf8")).toBe(
      "x",
    );
    expect(seen).toContain("node-v1/include/node/node.h");
  });

  it("still extracts from a file with tar 8", async () => {
    const dir = tempDir();
    const file = path.join(dir, "h.tgz");
    fs.writeFileSync(file, headersArchive());
    const out = tempDir();
    await compat.extract({ file, cwd: out, strip: 1 });
    expect(fs.existsSync(path.join(out, "include/node/node.h"))).toBe(true);
  });

  it("refuses entries that climb out of the folder", async () => {
    const src = tempDir();
    fs.writeFileSync(path.join(src, "evil"), "x");
    const file = path.join(src, "evil.tar");
    tar.createSync({ file, cwd: src, prefix: "../.." }, ["evil"]);
    const out = path.join(tempDir(), "a", "b");
    fs.mkdirSync(out, { recursive: true });
    await pipeline(
      Readable.from([fs.readFileSync(file)]),
      compat.extract({ cwd: out }),
    ).catch(() => {});
    expect(fs.existsSync(path.join(out, "..", "..", "evil"))).toBe(false);
  });
});
