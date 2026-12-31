import { randomBytes } from "node:crypto";
import { PassThrough, Readable, Writable } from "node:stream";
import { setFlagsFromString } from "node:v8";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEADLINES,
  openRemote,
} from "../../../features/file-manager/remote-fs/remote.js";
import { REMOTE_WORKER_LIMITS } from "../../../features/file-manager/remote-fs/start-worker.js";
import type { RemoteFs } from "../../../features/file-manager/remote-fs/types.js";
import { Command } from "../../../features/file-manager/remote-fs/smb/wire.js";
import { SmbServer } from "./smb-server.js";

const next = vi.hoisted(() => ({
  worker: null as (() => unknown) | null,
  started: [] as unknown[],
}));
vi.mock(
  "../../../features/file-manager/remote-fs/start-worker.js",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    startRemoteWorker: () => {
      const start = next.worker ?? startBundledWorker;
      next.worker = null;
      const worker = start();
      next.started.push(worker);
      return worker;
    },
  }),
);
const { startBundledWorker } = await import("./remote-worker.js");

const usual = { ...DEADLINES };
let server: SmbServer;
const opened: RemoteFs[] = [];

async function open(): Promise<RemoteFs> {
  const fs = await openRemote(
    "smb",
    { host: "127.0.0.1", username: "box", password: "secret" },
    { port: server.port, share: "media", domain: "WORKGROUP" },
  );
  opened.push(fs);
  return fs;
}

beforeEach(async () => {
  server = await new SmbServer({ cipher: 2 }).listen();
});
afterEach(async () => {
  Object.assign(DEADLINES, usual);
  for (const fs of opened.splice(0)) fs.close();
  await server.close();
});

// A process wide heap flag (CI sets one) beats a worker's own limit.
const heapFlag = /--max-old-space-size=(\d+)/.exec(
  `${process.env.NODE_OPTIONS} ${process.execArgv.join(" ")}`,
)?.[1];
const setHeapFlag = (mb: string | number) =>
  setFlagsFromString(`--max-old-space-size=${mb}`);

/** A worker that opens, then runs this code on its first call. */
const scripted =
  (code: string, heapMb = 32) =>
  () =>
    new Worker(
      `const { parentPort } = require("node:worker_threads");
     parentPort.on("message", (m) => {
       if (m.t === "open") parentPort.postMessage({ t: "opened" });
       else { ${code} }
     });`,
      {
        eval: true,
        resourceLimits: {
          ...REMOTE_WORKER_LIMITS,
          maxOldGenerationSizeMb: heapMb,
        },
      },
    );

describe("a file session in a worker", () => {
  it("copies both ways with the bytes intact", async () => {
    const fs = await open();
    const data = randomBytes(12_000_000);
    await fs.uploadFrom(Readable.from([data]), "/big.bin");
    expect(server.media.get("big.bin")!.equals(data)).toBe(true);
    const parts: Buffer[] = [];
    // A slow browser, so the window fills up and empties again.
    await fs.downloadTo(
      new Writable({
        write(chunk: Buffer, _encoding, done) {
          parts.push(chunk);
          setTimeout(done, 1);
        },
      }),
      "/big.bin",
      5,
    );
    expect(Buffer.concat(parts).equals(data.subarray(5))).toBe(true);
    expect((await fs.list("/")).map(({ name }) => name)).toEqual(["big.bin"]);
    await fs.ping();
    expect(await fs.home()).toBe("/");
    expect(await fs.size("/big.bin")).toBe(data.length);
    await fs.mkdir("/x");
    await fs.rename("/x", "/y");
    await fs.remove("/y", true);
    await fs.remove("/big.bin", false);
    expect(server.media.size).toBe(1);
  });

  it("passes on what the server refused and stays open", async () => {
    const fs = await open();
    await expect(
      fs.downloadTo(new PassThrough().resume(), "/gone", 0),
    ).rejects.toThrow("Could not read gone: not found");
    await expect(fs.size("/gone")).rejects.toThrow(/not found/);
    await expect(
      fs.uploadFrom(Readable.from([Buffer.from("x")]), "/no\\name"),
    ).rejects.toMatchObject({ name: "RemoteStopError" });
    expect(fs.closed).toBe(false);
    await fs.ping();
  });

  it("stops a download the browser gave up on", async () => {
    server.media.set("big.bin", randomBytes(16_000_000));
    const fs = await open();
    let bytes = 0;
    const sink: Writable = new Writable({
      write(chunk: Buffer, _encoding, done) {
        bytes += chunk.length;
        if (bytes > 1_000_000) sink.destroy(new Error("gone"));
        done();
      },
    });
    await expect(fs.downloadTo(sink, "/big.bin", 0)).rejects.toThrow("gone");
    await fs.ping();
    expect(
      server.seen.filter(({ command }) => command === Command.read).length,
    ).toBeLessThan(32);
  });

  it("stops an upload the browser gave up on", async () => {
    const fs = await open();
    const source = Readable.from(
      (async function* () {
        yield randomBytes(600_000);
        throw new Error("The browser left");
      })(),
    );
    await expect(fs.uploadFrom(source, "/part.bin")).rejects.toThrow(
      /upload was stopped/,
    );
    await fs.ping();
  });

  it("notices when the server goes away", async () => {
    const fs = await open();
    server.drop();
    await vi.waitFor(() => expect(fs.closed).toBe(true), { timeout: 3000 });
    await expect(fs.list("/")).rejects.toThrow(/closed the connection/);
    await expect(fs.downloadTo(new PassThrough(), "/a", 0)).rejects.toThrow(
      /closed the connection/,
    );
    await expect(fs.uploadFrom(Readable.from([]), "/a")).rejects.toThrow(
      /closed the connection/,
    );
  });

  it("ends its worker when closed", async () => {
    const fs = await open();
    const worker = next.started.at(-1) as Worker;
    const exit = new Promise((resolve) => worker.once("exit", resolve));
    fs.close();
    fs.close();
    await exit;
    expect(fs.closed).toBe(true);
  });
});

describe("a worker that goes wrong", () => {
  it("ends alone when it uses too much memory", async () => {
    const other = await open();
    next.worker = scripted(
      // Big chunks: many small objects keep a slow runner collecting for too long
      "const a = []; for (;;) a.push(new Array(1e5).fill(0));",
    );
    if (heapFlag) setHeapFlag(0);
    const fs = await openRemote("smb", {} as never, {}).finally(() => {
      if (heapFlag) setHeapFlag(heapFlag);
    });
    await expect(fs.list("/")).rejects.toThrow(
      "The file server sent more than Termix can hold, so the connection was closed",
    );
    expect(fs.closed).toBe(true);
    await other.ping();
  }, 30_000);

  it("ends alone when it crashes or leaves", async () => {
    const other = await open();
    next.worker = scripted('throw new Error("secret detail");');
    const crashed = await openRemote("smb", {} as never, {});
    await expect(crashed.list("/")).rejects.toThrow(
      "The file connection stopped because of an error",
    );
    next.worker = scripted("process.exit(0);");
    const left = await openRemote("smb", {} as never, {});
    await expect(left.list("/")).rejects.toThrow("The file connection ended");
    await other.ping();
  });

  it("is ended when it is stuck in a loop", async () => {
    DEADLINES.list = 300;
    next.worker = scripted("for (;;);");
    const fs = await openRemote("smb", {} as never, {});
    await expect(fs.list("/")).rejects.toThrow(/took too long/);
    expect(fs.closed).toBe(true);
  });

  it("is ended when a copy stands still", async () => {
    DEADLINES.stall = 300;
    DEADLINES.begin = 300;
    for (const copy of [
      (fs: RemoteFs) => fs.downloadTo(new PassThrough().resume(), "/a", 0),
      (fs: RemoteFs) => fs.uploadFrom(Readable.from([Buffer.from("x")]), "/a"),
    ]) {
      next.worker = scripted("");
      const fs = await openRemote("smb", {} as never, {});
      await expect(copy(fs)).rejects.toThrow(/took too long/);
    }
  });
});
