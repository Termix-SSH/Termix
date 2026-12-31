import { Worker } from "node:worker_threads";
import type { KeepassEntry, KeepassInput } from "./read-file.js";
import type { KeepassAnswer } from "./worker.js";

/** Opening a normal file takes about a second. */
const TIMEOUT_MS = 30_000;
/** Each one may need the memory its key derivation asks for. */
const MAX_AT_ONCE = 2;

let running = 0;
const waiting: Array<() => void> = [];

async function turn(): Promise<void> {
  if (running < MAX_AT_ONCE) running++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
}

/** Hands the turn to whoever waits, or gives it back. */
function done(): void {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

function startWorker(input: KeepassInput): Worker {
  return new Worker(new URL("./worker.js", import.meta.url), {
    workerData: input,
    resourceLimits: { maxOldGenerationSizeMb: 512 },
  });
}

/**
 * Opens a KeePass file in a thread of its own, so a slow key derivation does
 * not hold up the server and a file made to be slow can be stopped.
 */
export async function openKeepassFile(
  input: KeepassInput,
  start: (input: KeepassInput) => Worker = startWorker,
  timeoutMs = TIMEOUT_MS,
): Promise<KeepassEntry[]> {
  await turn();
  let worker: Worker | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    const answer = await new Promise<KeepassAnswer>((resolve) => {
      worker = start(input);
      worker.once("message", resolve);
      const failed = (error: string) => () => resolve({ error });
      worker.once("error", failed("The KeePass file could not be opened"));
      worker.once("exit", failed("The KeePass file could not be opened"));
      timer = setTimeout(
        failed("The KeePass file took too long to open"),
        timeoutMs,
      );
    });
    if ("error" in answer) throw new Error(answer.error);
    return answer.entries;
  } finally {
    clearTimeout(timer);
    await worker?.terminate();
    done();
  }
}
