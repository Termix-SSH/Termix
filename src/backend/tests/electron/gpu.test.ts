import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const gpu = require("../../../../electron/gpu.cjs");

describe("hardwareAccelerationOff", () => {
  it("is on by default on every platform", () => {
    expect(gpu.hardwareAccelerationOff({}, {})).toBe(false);
    expect(
      gpu.hardwareAccelerationOff({}, { hardwareAcceleration: true }),
    ).toBe(false);
  });

  it("is off with the env switch or the setting", () => {
    expect(gpu.hardwareAccelerationOff({ ELECTRON_DISABLE_GPU: "1" }, {})).toBe(
      true,
    );
    expect(
      gpu.hardwareAccelerationOff({}, { hardwareAcceleration: false }),
    ).toBe(true);
  });
});

describe("watchGpuCrashes", () => {
  function setup() {
    const app = new EventEmitter();
    const save = vi.fn();
    gpu.watchGpuCrashes(app, { save, log: () => {} });
    return { app, save };
  }

  it("turns acceleration off after repeated GPU crashes", () => {
    const { app, save } = setup();
    app.emit("child-process-gone", {}, { type: "GPU", reason: "crashed" });
    expect(save).not.toHaveBeenCalled();
    app.emit("child-process-gone", {}, { type: "GPU", reason: "crashed" });
    app.emit("child-process-gone", {}, { type: "GPU", reason: "crashed" });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ hardwareAcceleration: false });
  });

  it("ignores clean exits and other processes", () => {
    const { app, save } = setup();
    for (let i = 0; i < 3; i++) {
      app.emit("child-process-gone", {}, { type: "GPU", reason: "clean-exit" });
      app.emit(
        "child-process-gone",
        {},
        { type: "Utility", reason: "crashed" },
      );
    }
    expect(save).not.toHaveBeenCalled();
  });
});
