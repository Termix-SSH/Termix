import { describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import {
  readRecording,
  recordControl,
  recordingRefusal,
} from "@/features/session-recording/live";

describe("what a session says about its recording", () => {
  it("reads the message, also one from an older server", () => {
    expect(readRecording({})).toEqual({ active: true, required: false });
    expect(
      readRecording({ active: false, required: true, cutShort: "diskFull" }),
    ).toEqual({ active: false, required: true, cutShort: "diskFull" });
  });

  it("only takes its own code for a refusal", () => {
    expect(recordingRefusal({ code: "RECORDING_REQUIRED" })).toBeTruthy();
    expect(recordingRefusal({ code: "access-denied" })).toBeNull();
    expect(recordingRefusal(new Error("x"))).toBeNull();
  });
});

describe("the Record control", () => {
  it("turns recording on and off", () => {
    const setOn = vi.fn();
    const start = recordControl(null, setOn);
    start.run();
    const stop = recordControl({ active: true, required: false }, setOn);
    stop.run();
    // One that is required but failed can be tried again.
    recordControl({ active: false, required: true }, setOn).run();
    expect(setOn.mock.calls).toEqual([[true], [false], [true]]);
    expect(start.label).not.toBe(stop.label);
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("explains why a required recording can't be stopped", () => {
    const setOn = vi.fn();
    recordControl({ active: true, required: true }, setOn).run();
    expect(setOn).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalled();
  });
});
