import assert from "node:assert";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as fc from "fast-check";
import {
  fileHeader,
  openPlain,
  sealFrame,
  type PlainRecording,
} from "../../../features/session-recording/crypto.js";
import { createIndexes } from "../../../features/session-recording/seek.js";
import {
  castToText,
  searchCast,
} from "../../../features/session-recording/text.js";
import { readInstructions } from "../../../../types/session-recording/guacamole.js";
import { fuzz, hostile } from "../../fuzz/harness.js";

/** The bytes in pieces of the sizes given, over and over. */
async function* pieces(bytes: Buffer, sizes: number[]) {
  for (let at = 0, i = 0; at < bytes.length; i++) {
    const size = sizes[i % sizes.length];
    yield bytes.subarray(at, at + size);
    at += size;
  }
}

const cast = [
  '{"version":2,"width":80,"height":24,"timestamp":1700000000}',
  '[0.1,"o","$ ls\\r\\n"]',
  '[0.5,"o","\\u001b[1;32mok\\u001b[0m\\tdone\\b!\\n"]',
  '[1,"r","100x30"]',
  '[1.5,"i","q"]',
  '[2,"o","\\u001b[?1049hfull\\u001b[?1049l\\u001b]0;title\\u0007\\u001b[5@\\u001b[2P\\u001b[K\\n"]',
  "",
].join("\n");

fuzz({
  name: "recording-cast",
  input: hostile([cast], {
    words: [
      '[1,"o","',
      '"]\n',
      "\\u001b[",
      "\\u001b]",
      "\\u009b",
      "999999999",
      "@",
      "P",
      "X",
      "C",
      "G",
      "\\n",
      "\\r",
      "\\t",
      ";",
      "?1049h",
      "NaN",
      "1e999",
      "[[[[[[[[",
    ],
  }),
  run: async (input) => {
    const read = () => pieces(input, [7, 1, 4096]);
    for await (const text of castToText(read(), "2026-01-01T00:00:00.000Z")) {
      assert.equal(typeof text, "string");
    }
    for await (const text of castToText(read(), null)) {
      assert.ok(text.endsWith("\n"));
    }
    const found = await searchCast(read(), "o", 5);
    assert.ok(found.matches.length <= 5);
    const index = createIndexes();
    await index(1, "asciicast", recording(input));
  },
});

function recording(bytes: Buffer): PlainRecording {
  return {
    size: bytes.length,
    read: (start = 0, end = bytes.length) =>
      pieces(bytes.subarray(start, end), [11, 300]),
  };
}

const instruction = (...parts: string[]) =>
  `${parts.map((p) => `${[...p].length}.${p}`).join(",")};`;

const desktop = [
  instruction("size", "0", "1024", "768"),
  instruction("sync", "1000"),
  instruction("size", "-1", "16", "16"),
  instruction("cursor", "0", "0", "-1", "0", "0", "16", "16"),
  instruction("video", "3", "0", "video/x-termix-rustdesk"),
  instruction("blob", "3", "AQIDBA=="),
  instruction("mouse", "1", "2", "0", "1200"),
  instruction("termix-keyframe"),
  instruction("name", "Büro ☃"),
  instruction("sync", "2000"),
].join("");

fuzz({
  name: "recording-desktop",
  input: hostile([desktop], {
    words: ["99999999.", "4.sync,", "4.blob,", "0.;", ",", ";", ".", "\x80"],
  }),
  run: async (input) => {
    const whole = readInstructions(input);
    for (const { start, end } of whole.instructions) {
      assert.ok(start >= 0 && end > start && end <= input.length);
    }
    assert.ok(whole.rest >= 0 && whole.rest <= input.length);
    const index = createIndexes();
    const result = await index(1, "guacamole", recording(input));
    for (const { offset } of result.points) {
      assert.ok(offset >= 0 && offset <= input.length);
    }
  },
});

const key = Buffer.alloc(32, 7);
const folder = await fs.mkdtemp(path.join(os.tmpdir(), "termix-fuzz-rec-"));
const file = path.join(folder, "recording");
let runs = 0;

async function readAll(
  plain: PlainRecording,
  start?: number,
  end?: number,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of plain.read(start, end)) parts.push(part);
  return Buffer.concat(parts);
}

/** Opened under a new name each time, as frame lists are kept by name. */
async function withFile(
  bytes: Buffer,
  use: (name: string) => Promise<void>,
): Promise<void> {
  const name = `${file}-${runs++}`;
  await fs.writeFile(name, bytes);
  try {
    await use(name);
  } finally {
    await fs.rm(name);
  }
}

fuzz({
  name: "recording-encrypted",
  input: hostile(
    [
      Buffer.concat([
        fileHeader(),
        sealFrame(key, Buffer.from("first frame\n")),
        sealFrame(key, Buffer.from("second")),
      ]),
    ],
    { words: [Buffer.from([0, 0, 0, 28]), Buffer.from([4, 0, 0, 1])] },
  ),
  run: (input) =>
    withFile(input, async (name) => {
      const plain = await openPlain(name, key);
      const all = await readAll(plain);
      assert.ok(all.length <= plain.size);
      await readAll(plain, 3, 20);
    }),
});

fuzz({
  name: "recording-written",
  input: hostile(["abc\ndef", ""]),
  run: (input) => {
    const frames: Buffer[] = [];
    for (let at = 0; at < input.length; at += 37) {
      frames.push(input.subarray(at, at + 37));
    }
    return withFile(
      Buffer.concat([
        fileHeader(),
        ...frames.map((part) => sealFrame(key, part)),
      ]),
      async (name) => {
        const plain = await openPlain(name, key);
        assert.equal(plain.size, input.length);
        assert.deepStrictEqual(await readAll(plain), input);
        const start = input.length >> 2;
        const end = input.length - (input.length >> 3);
        assert.deepStrictEqual(
          await readAll(plain, start, end),
          input.subarray(start, Math.max(start, end)),
        );
      },
    );
  },
});
