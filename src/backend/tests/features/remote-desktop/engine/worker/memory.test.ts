import net, { type AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { wasmBytes } from "../wasm-bytes.js";
import { EngineCore } from "../../../../../features/remote-desktop/engine/worker/core.js";
import { EngineSession } from "../../../../../features/remote-desktop/engine/session.js";
import type { EngineWorker } from "../../../../../features/remote-desktop/engine/session.js";
import type { FromWorker } from "../../../../../features/remote-desktop/engine/messages.js";
import {
  ENGINE_MEMORY_BYTES,
  MEMORY_MESSAGE,
} from "../../../../../features/remote-desktop/engine/worker/memory.js";
import { loadWasm } from "../../../../../features/remote-desktop/engine/worker/wasm.js";

const module = new WebAssembly.Module(wasmBytes as BufferSource);
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** An open VNC server with a black screen of this size. */
async function vncServer(width: number, height: number): Promise<number> {
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    let step = 0;
    socket.write("RFB 003.008\n");
    socket.on("data", () => {
      step += 1;
      if (step === 1) socket.write(Buffer.from([1, 1]));
      if (step === 2) socket.write(Buffer.alloc(4));
      if (step === 3) {
        const init = Buffer.alloc(24);
        init.writeUInt16BE(width, 0);
        init.writeUInt16BE(height, 2);
        socket.write(init);
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  cleanups.push(() => server.close());
  return (server.address() as AddressInfo).port;
}

/** A session on the real worker, with its messages kept. */
function session(port: number, memoryLimit: number) {
  const worker = new Worker(
    new URL(
      "../../../../../features/remote-desktop/engine/worker.ts",
      import.meta.url,
    ),
    {
      workerData: { wasm: module, memoryLimit },
      execArgv: ["--import", tsx],
    },
  );
  const seen: FromWorker[] = [];
  worker.on("message", (message: FromWorker) => seen.push(message));
  const onEnd = vi.fn();
  const live = new EngineSession({
    config: {
      protocol: "vnc",
      settings: { hostname: "127.0.0.1", port: String(port) },
    },
    worker: worker as unknown as EngineWorker,
    log: () => {},
    onEnd,
  });
  cleanups.push(() => live.end());
  return { seen, onEnd };
}

const errors = (seen: FromWorker[]) => seen.filter((m) => m.t === "error");

describe("session memory", () => {
  it("ends only the session that takes too much", async () => {
    const limit = 150 * 1024 * 1024;
    const small = session(await vncServer(800, 600), limit);
    const huge = session(await vncServer(6400, 6400), limit);
    await vi.waitFor(() => expect(huge.onEnd).toHaveBeenCalled(), 20_000);
    expect(errors(huge.seen)).toMatchObject([{ message: MEMORY_MESSAGE }]);
    // Long enough for the small one's own check to have run too.
    await new Promise((done) => setTimeout(done, 1500));
    expect(errors(small.seen)).toEqual([]);
    expect(small.onEnd).not.toHaveBeenCalled();
  }, 40_000);

  it("stops the module at its maximum and says it was memory", () => {
    const wasm = loadWasm(module);
    expect(wasm.out_of_memory()).toBe(false);
    const posted: FromWorker[] = [];
    const core = new EngineCore({ post: (m) => posted.push(m) }, wasm, {
      rdp: () => ({
        start: () => {
          for (;;) new wasm.Surface(4096, 4096);
        },
        mouse: () => {},
        key: () => {},
        resize: () => {},
        clipboard: () => {},
        stop: () => {
          throw new Error("the module is gone");
        },
      }),
    });
    core.handle({ t: "start", config: { protocol: "rdp", settings: {} } });
    expect(wasm.out_of_memory()).toBe(true);
    expect(wasm.memory.buffer.byteLength).toBeLessThanOrEqual(
      ENGINE_MEMORY_BYTES,
    );
    expect(errors(posted)).toMatchObject([{ message: MEMORY_MESSAGE }]);
  });
});
