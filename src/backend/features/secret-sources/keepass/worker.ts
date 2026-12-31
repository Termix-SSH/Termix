import { parentPort, workerData } from "node:worker_threads";
import {
  KeepassError,
  readKeepassFile,
  type KeepassEntry,
  type KeepassInput,
} from "./read-file.js";

export type KeepassAnswer = { entries: KeepassEntry[] } | { error: string };

// Worker entry (keepass/worker.js once built): opens one file and ends.
readKeepassFile(workerData as KeepassInput).then(
  (entries) => parentPort?.postMessage({ entries } satisfies KeepassAnswer),
  (error) =>
    parentPort?.postMessage({
      error:
        error instanceof KeepassError
          ? error.message
          : "The KeePass file could not be opened",
    } satisfies KeepassAnswer),
);
