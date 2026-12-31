import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { ConcurrentLimiter } from "../../../utils/limiter.js";
import {
  ImportFormatError,
  type AppFormat,
  type ParseOutput,
} from "./index.js";
import { readApp, type AppAnswer, type AppInput } from "./read-app.js";

/** The largest normal import takes a second or two. */
const TIMEOUT_MS = 30_000;
const MAX_AT_ONCE = 2;

const FAILED = "The file could not be read";
const TOO_SLOW = "The file took too long to read";

const SCRIPT = new URL("./worker.js", import.meta.url);
const turns = new ConcurrentLimiter(MAX_AT_ONCE);

function inWorker(
  input: AppInput,
  script: URL,
  timeoutMs: number,
): Promise<AppAnswer> {
  return new Promise<AppAnswer>((resolve) => {
    const worker = new Worker(script, {
      workerData: input,
      resourceLimits: { maxOldGenerationSizeMb: 1024 },
    });
    const finish = (answer: AppAnswer) => {
      clearTimeout(timer);
      resolve(answer);
      void worker.terminate();
    };
    const timer = setTimeout(() => finish({ error: TOO_SLOW }), timeoutMs);
    worker.once("message", finish);
    worker.once("error", () => finish({ error: FAILED }));
    worker.once("exit", () => finish({ error: FAILED }));
  });
}

/**
 * Reads another app's file in a thread of its own, so a file made to be slow
 * can't hold up the server and can be stopped.
 */
export async function openApp(
  input: AppInput,
  script = SCRIPT,
  timeoutMs = TIMEOUT_MS,
): Promise<ParseOutput & { format: AppFormat }> {
  const answer = await turns.run(async () =>
    // Tests run the sources, where no worker is built.
    existsSync(script) ? inWorker(input, script, timeoutMs) : readApp(input),
  );
  if ("parsed" in answer) return answer.parsed;
  if (answer.code) throw new ImportFormatError(answer.code, answer.error);
  throw new Error(answer.error);
}
