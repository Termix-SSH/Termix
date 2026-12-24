import { parentPort, workerData } from "node:worker_threads";
import { readApp, type AppAnswer, type AppInput } from "./read-app.js";

// Worker entry (importers/worker.js once built): reads one import and ends.
parentPort?.postMessage(readApp(workerData as AppInput) satisfies AppAnswer);
