import { describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => [] as unknown[]);
vi.mock("node:worker_threads", () => ({
  Worker: class {
    constructor(_url: URL, options: unknown) {
      seen.push(options);
    }
  },
}));

import {
  WORKER_LIMITS,
  spawnWorker,
} from "../../../../features/remote-desktop/engine/index.js";

describe("engine worker limits", () => {
  it("caps the heap of every session worker", () => {
    spawnWorker({} as WebAssembly.Module);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ resourceLimits: WORKER_LIMITS });
    expect(WORKER_LIMITS.maxOldGenerationSizeMb).toBeLessThanOrEqual(512);
  });
});
