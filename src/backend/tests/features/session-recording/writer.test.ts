import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hashPlain,
  newRecordingKey,
  openPlain,
} from "../../../features/session-recording/crypto.js";
import {
  failureReason,
  freeBytes,
  MIN_FREE_BYTES,
  RecordingFile,
  type CutShort,
} from "../../../features/session-recording/writer.js";

let dir: string;
let file: string;
const failed: CutShort[] = [];
const onFail = (reason: CutShort) => void failed.push(reason);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-writer-"));
  file = path.join(dir, "user", "a.cast");
  failed.length = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function readBack(key: Buffer | null): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of (await openPlain(file, key)).read()) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString();
}

const noSpace = () => Object.assign(new Error("full"), { code: "ENOSPC" });

describe("a recording file", () => {
  it("is encrypted on disk and reads back, with a matching hash", async () => {
    const key = newRecordingKey();
    const writer = await RecordingFile.create({ path: file, key, onFail });
    writer.write("secret é ");
    await writer.settled();
    writer.write("output");
    const { sha256, size } = await writer.close();

    expect(fs.readFileSync(file).includes("secret")).toBe(false);
    expect(await readBack(key)).toBe("secret é output");
    expect(size).toBe(Buffer.byteLength("secret é output"));
    expect(await hashPlain(file, key)).toBe(sha256);
    expect(failed).toEqual([]);
  });

  it("is only readable by Termix", async () => {
    if (process.platform === "win32") return;
    const writer = await RecordingFile.create({
      path: file,
      key: null,
      onFail,
    });
    await writer.close();
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
  });

  it("writes in the background by itself, many writes at once", async () => {
    const append = vi.fn(async (handle, data) => {
      await handle.appendFile(data);
    });
    const writer = await RecordingFile.create({
      path: file,
      key: null,
      onFail,
      io: { append },
    });
    for (let i = 0; i < 500; i++) writer.write("x");
    expect(append).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(append).toHaveBeenCalledTimes(1));
    await writer.close();
    expect(fs.readFileSync(file, "utf8")).toHaveLength(500);
  });

  it("never writes into a file or link that is already there", async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(path.join(dir, "victim"), "keep");
    fs.symlinkSync(path.join(dir, "victim"), file);
    await expect(
      RecordingFile.create({ path: file, key: null, onFail }),
    ).rejects.toMatchObject({ reason: "failed" });
    expect(fs.readFileSync(path.join(dir, "victim"), "utf8")).toBe("keep");
  });

  it("does not start on a disk that is almost full", async () => {
    await expect(
      RecordingFile.create({
        path: file,
        key: null,
        onFail,
        io: { freeBytes: async () => MIN_FREE_BYTES - 1 },
      }),
    ).rejects.toMatchObject({ reason: "diskFull" });
    expect(fs.existsSync(file)).toBe(false);
  });

  it("leaves no file behind when its start can't be written", async () => {
    await expect(
      RecordingFile.create({
        path: file,
        key: newRecordingKey(),
        onFail,
        io: { append: async () => Promise.reject(noSpace()) },
      }),
    ).rejects.toMatchObject({ reason: "diskFull" });
    expect(fs.existsSync(file)).toBe(false);
  });

  it("keeps what was written before the disk filled up", async () => {
    const key = newRecordingKey();
    let full = false;
    const writer = await RecordingFile.create({
      path: file,
      key,
      onFail,
      io: {
        append: async (handle, data) => {
          if (!full) return void (await handle.appendFile(data));
          // Half of it still lands on the disk.
          await handle.appendFile(data.subarray(0, 10));
          throw noSpace();
        },
      },
    });
    writer.write("before");
    await writer.settled();
    full = true;
    writer.write("after");
    await writer.settled();
    expect(failed).toEqual(["diskFull"]);
    expect(writer.failure).toBe("diskFull");
    writer.write("ignored");
    const { sha256, size } = await writer.close();
    expect(await readBack(key)).toBe("before");
    expect(size).toBe(6);
    expect(await hashPlain(file, key)).toBe(sha256);
  });

  it("stops before it takes the last space on the disk", async () => {
    const free = vi.fn(async () => Infinity);
    const writer = await RecordingFile.create({
      path: file,
      key: null,
      onFail,
      io: { freeBytes: free },
    });
    free.mockResolvedValue(MIN_FREE_BYTES - 1);
    writer.write("x".repeat(17 * 1024 * 1024));
    await writer.settled();
    expect(failed).toEqual(["diskFull"]);
    await writer.close();
    expect(fs.statSync(file).size).toBeLessThan(17 * 1024 * 1024);
  });

  it("gives up on a disk that can't keep up, without waiting for it", async () => {
    let release = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    const writer = await RecordingFile.create({
      path: file,
      key: null,
      onFail,
      maxWaiting: 2 * 1024 * 1024,
      io: { append: () => slow },
    });
    writer.write("x".repeat(1024 * 1024));
    // On its way to the disk still counts.
    expect(failed).toEqual([]);
    writer.write("x".repeat(1024 * 1024 + 1));
    expect(failed).toEqual(["tooSlow"]);
    release();
    await writer.close();
  });
});

it("tells a full disk from other failures", () => {
  expect(failureReason(noSpace())).toBe("diskFull");
  expect(failureReason({ code: "EDQUOT" })).toBe("diskFull");
  expect(failureReason({ code: "EACCES" })).toBe("failed");
  expect(failureReason(null)).toBe("failed");
});

it("reads the free space, and treats a folder that can't tell as fine", async () => {
  expect(await freeBytes(os.tmpdir())).toBeGreaterThan(0);
  expect(await freeBytes(path.join(os.tmpdir(), "termix-not-there"))).toBe(
    Infinity,
  );
});

describe("reading parts of a recording", () => {
  it("gives any byte range, across frames", async () => {
    const key = newRecordingKey();
    const plain = crypto.randomBytes(3 * 1024 * 1024).toString("base64");
    const writer = await RecordingFile.create({ path: file, key, onFail });
    writer.write(plain.slice(0, 1000));
    await writer.settled();
    writer.write(plain.slice(1000));
    await writer.close();

    const recording = await openPlain(file, key);
    expect(recording.size).toBe(plain.length);
    for (const [start, end] of [
      [0, 10],
      [995, 1005],
      [1024 * 1024 + 990, 1024 * 1024 + 1010],
      [plain.length - 5, plain.length],
    ]) {
      let text = "";
      for await (const chunk of recording.read(start, end)) text += chunk;
      expect(text).toBe(plain.slice(start, end));
    }
  });

  it("keeps everything before a cut off last frame", async () => {
    const key = newRecordingKey();
    const writer = await RecordingFile.create({ path: file, key, onFail });
    writer.write("first");
    await writer.settled();
    writer.write("second");
    await writer.close();
    fs.truncateSync(file, fs.statSync(file).size - 3);
    expect(await readBack(key)).toBe("first");
  });

  it("refuses a damaged or foreign file", async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "plain text");
    await expect(openPlain(file, newRecordingKey())).rejects.toThrow(
      "Not an encrypted recording",
    );
    fs.writeFileSync(
      file,
      Buffer.concat([Buffer.from("TMXREC1\n"), Buffer.alloc(40, 0xff)]),
    );
    await expect(openPlain(file, newRecordingKey())).rejects.toThrow("damaged");
  });
});
