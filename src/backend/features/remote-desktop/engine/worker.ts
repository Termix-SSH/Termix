import { parentPort, workerData } from "node:worker_threads";
import type { FromWorker, ToWorker } from "./messages.js";
import { Status } from "./protocol.js";
import { EngineCore } from "./worker/core.js";
import { CLIENTS } from "./worker/clients.js";
import {
  MEMORY_MESSAGE,
  SESSION_MEMORY_BYTES,
  watchMemory,
} from "./worker/memory.js";
import { loadWasm } from "./worker/wasm.js";

// Worker entry (engine/worker.js once built): one remote desktop session per worker.
const port = parentPort;
if (port) {
  const data = workerData as {
    wasm: WebAssembly.Module;
    memoryLimit?: number;
  };
  const wasm = loadWasm(data.wasm);
  const core = new EngineCore(
    { post: (message: FromWorker) => port.postMessage(message) },
    wasm,
    CLIENTS,
  );
  process.on("uncaughtException", (error) => core.crashed(error));
  watchMemory(wasm, data.memoryLimit ?? SESSION_MEMORY_BYTES, (bytes) => {
    core.log("warn", "Remote desktop session used too much memory", { bytes });
    core.fail(MEMORY_MESSAGE, Status.SERVER_ERROR);
  });
  port.on("message", (message: ToWorker) => {
    core.handle(message);
    if (message.t === "stop") setTimeout(() => process.exit(0), 200);
  });
}
