import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  fileHeader,
  openPlain,
  sealFrame,
  type PlainRecording,
} from "../../../features/session-recording/crypto.js";

const key = crypto.randomBytes(32);
let folder: string;
let file: string;

beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(os.tmpdir(), "termix-rec-"));
  file = path.join(folder, "recording");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(folder, { recursive: true, force: true });
});

async function write(sizes: number[]): Promise<Buffer> {
  const parts = sizes.map((size) => crypto.randomBytes(size));
  const frames = parts.map((part) => sealFrame(key, part));
  await fs.writeFile(file, Buffer.concat([fileHeader(), ...frames]));
  return Buffer.concat(parts);
}

async function readAll(plain: PlainRecording, start?: number, end?: number) {
  const parts: Buffer[] = [];
  for await (const part of plain.read(start, end)) parts.push(part);
  return Buffer.concat(parts);
}

it("reads frames of any size, also ones over a block edge", async () => {
  const bytes = await write([10, 200_000, 100_000, 0, 700_000, 5, 300_000]);
  const plain = await openPlain(file, key);
  expect(plain.size).toBe(bytes.length);
  expect((await readAll(plain)).equals(bytes)).toBe(true);
  for (const [start, end] of [
    [5, 20],
    [199_000, 301_000],
    [1_000_000, 1_000_020],
  ]) {
    const part = await readAll(plain, start, end);
    expect(part.equals(bytes.subarray(start, end))).toBe(true);
  }
});

it("reads many small frames with a few disk reads", async () => {
  const bytes = await write(Array<number>(3000).fill(20));
  const plain = await openPlain(file, key);
  const handle = await fs.open(file, "r");
  const read = vi.spyOn(Object.getPrototypeOf(handle), "read");
  await handle.close();
  expect((await readAll(plain)).equals(bytes)).toBe(true);
  expect(read.mock.calls.length).toBeGreaterThan(0);
  expect(read.mock.calls.length).toBeLessThan(5);
});

it("says so when the file got shorter after it was opened", async () => {
  await write([1000, 1000]);
  const plain = await openPlain(file, key);
  await fs.truncate(file, 1500);
  await expect(readAll(plain)).rejects.toThrow("cut off");
});
