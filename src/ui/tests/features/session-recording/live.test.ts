import { describe, expect, it } from "vitest";
import {
  readRecording,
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
