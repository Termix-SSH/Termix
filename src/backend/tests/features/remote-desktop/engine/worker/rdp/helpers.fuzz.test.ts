/** What an RDP server or a viewer names: drive paths, masks and file lists. */
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";
import * as fc from "fast-check";
import { fuzz, hostile } from "../../../../../fuzz/harness.js";
import {
  DriveCallbacks,
  matchesMask,
} from "../../../../../../features/remote-desktop/engine/worker/rdp/drive.js";
import { DriveFolder } from "../../../../../../features/remote-desktop/engine/worker/filesystem.js";
import {
  checkFiles,
  cleanPath,
} from "../../../../../../features/remote-desktop/engine/worker/clipboard-files.js";
import { parseMonitors } from "../../../../../../features/remote-desktop/engine/worker/rdp/monitors.js";
import { normalizeKdcUrl } from "../../../../../../features/remote-desktop/engine/worker/rdp/kdc-url.js";
import { normalizeLineEndings } from "../../../../../../features/remote-desktop/engine/worker/line-endings.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "fuzz-drive-"));
fs.writeFileSync(path.join(base, "outside.txt"), "keep");
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

const PIECES = [
  "..",
  ".",
  "\\",
  "/",
  "a.txt",
  "Download",
  "*",
  "?",
  "\0",
  "C:",
  "aux",
  "outside.txt",
  "drive",
  " ",
  "~",
  "a".repeat(300),
  "é",
  "\u202e",
];
const remotePath = fc
  .array(fc.constantFrom(...PIECES), { maxLength: 12 })
  .map((parts) => parts.join(""));

const operation = fc.record({
  kind: fc.nat({ max: 8 }),
  path: remotePath,
  other: remotePath,
  number: fc.oneof(
    fc.nat({ max: 6 }),
    fc.constantFrom(0x40, 0x1000, 0x40000000, 0xffffffff),
  ),
  flags: fc.nat({ max: 0x1fff }),
});

const operations = fc
  .array(operation, { maxLength: 20 })
  .map((list) => Buffer.from(JSON.stringify(list)));

fuzz({
  name: "rdp-drive",
  input: operations,
  runs: 200,
  run(input) {
    let list: {
      kind: number;
      path: string;
      other: string;
      number: number;
      flags: number;
    }[];
    try {
      list = JSON.parse(input.toString());
    } catch {
      return;
    }
    const root = path.join(base, "drive");
    const drive = new DriveCallbacks(new DriveFolder(root), () => {});
    const handles = [0];
    try {
      for (const op of list) {
        const id = handles[op.number % handles.length];
        switch (op.kind) {
          case 0:
          case 1: {
            const made = drive.create(
              op.path,
              op.kind === 0 ? op.number % 7 : 3,
              op.flags,
              op.number,
            );
            if (made.handle) handles.push(made.handle);
            break;
          }
          case 2:
            drive.read(id, op.flags, Math.min(op.number, 1 << 20));
            break;
          case 3:
            drive.write(id, op.flags, Buffer.from(op.other));
            break;
          case 4:
            drive.list(id, op.path);
            break;
          case 5:
            drive.set(id, "rename", op.other, op.flags & 1);
            break;
          case 6:
            drive.set(id, "delete", (op.flags & 1) === 1, 0);
            break;
          case 7:
            drive.set(id, "truncate", op.flags, 0);
            break;
          default:
            drive.close(id);
            drive.info(id);
        }
      }
    } finally {
      drive.reset();
      // Nothing may appear or change beside the drive folder.
      assert.deepStrictEqual(
        fs.readdirSync(base).filter((name) => name !== "drive"),
        ["outside.txt"],
      );
      assert.strictEqual(
        fs.readFileSync(path.join(base, "outside.txt"), "utf8"),
        "keep",
      );
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
});

fuzz({
  name: "rdp-drive-mask",
  input: hostile(["*.txt\n a.txt", "*a*a*a*b\n" + "a".repeat(200)], {
    words: ["*", "?", "a", "*a"],
  }),
  limitMs: 500,
  run(input) {
    const [mask, name = ""] = input.toString("utf8").split("\n");
    matchesMask(mask.slice(0, 4096), name.slice(0, 255));
  },
});

const clipboardJson = fc
  .array(
    fc.record({
      path: fc.oneof(remotePath, fc.string({ unit: "binary", maxLength: 300 })),
      size: fc.oneof(fc.integer(), fc.double(), fc.constant(null)),
      directory: fc.oneof(fc.boolean(), fc.string()),
      modified: fc.double(),
    }),
    { maxLength: 30 },
  )
  .map((files) => Buffer.from(JSON.stringify(files)));

fuzz({
  name: "rdp-clipboard-files",
  input: hostile(
    ['[{"path":"a/b.txt","size":3,"directory":false,"modified":1}]'],
    { make: clipboardJson, words: ["..", "/", "con", ".", " "] },
  ),
  run(input) {
    const text = input.toString("utf8");
    const one = cleanPath(text.slice(0, 100_000));
    if (one !== null) {
      const parts = one.split("/");
      assert(!parts.includes("..") && !parts.includes(""), one);
      assert(!one.startsWith("/"), one);
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return;
    }
    const checked = checkFiles(value);
    if ("refused" in checked) return;
    const names = checked.files.map((f) => f.path.toLowerCase());
    assert.strictEqual(new Set(names).size, names.length);
  },
});

fuzz({
  name: "rdp-settings",
  input: hostile(
    [
      '[{"x":0,"y":0,"width":1920,"height":1080,"scale":100,"primary":true},{"x":1920,"y":0,"width":1280,"height":720,"scale":150}]',
      "https://kdc.example.com/KdcProxy",
      "kdc.example.com:88",
      "a\r\nb\rc\n",
    ],
    { words: ["[", "{", "://", ":", "]", "\r", '"x":'] },
  ),
  run(input) {
    const text = input.toString("utf8");
    parseMonitors(text);
    const url = normalizeKdcUrl(text);
    if (url) new URL(url);
    normalizeLineEndings(text, "windows");
    normalizeLineEndings(text, "unix");
  },
});
