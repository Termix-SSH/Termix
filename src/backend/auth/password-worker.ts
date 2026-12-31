import { parentPort, workerData } from "node:worker_threads";
import { runSlowPasswordJob, type SlowPasswordJob } from "./password-slow.js";

// Worker entry (password-worker.js once built): one job, then it ends.
void runSlowPasswordJob(workerData as SlowPasswordJob).then((answer) =>
  parentPort?.postMessage(answer),
);
