/**
 * Session recording for tests of the features that record. Use it with:
 *
 * vi.mock("<features>/session-recording/policy.js", async (original) =>
 *   (await import("<fixtures>/recording.js")).policyMock(await original()));
 * vi.mock("<features>/session-recording/recorder.js", async () =>
 *   (await import("<fixtures>/recording.js")).recorderMock());
 */
import type { RecordingPolicy } from "../../features/session-recording/policy.js";
import type {
  LiveRecording,
  RecordingEnd,
} from "../../features/session-recording/recorder.js";
import {
  RecordingError,
  type CutShort,
} from "../../features/session-recording/writer.js";

interface FakeRecording {
  subject: Record<string, unknown>;
  data: string;
  end: RecordingEnd | null;
  discarded: boolean;
  /** The recording fails partway through. */
  cut: (reason: CutShort) => void;
}

const OFF: RecordingPolicy = { on: false, required: false, typedKeys: false };

export const recording = {
  policy: { ...OFF },
  /** The settings can't be read. */
  policyFails: false,
  /** What was asked for: host id and saved keys. */
  asked: [] as unknown[][],
  /** Why a recording can't start. */
  startFails: null as CutShort | null,
  made: [] as FakeRecording[],
  reset() {
    this.policy = { ...OFF };
    this.policyFails = false;
    this.asked = [];
    this.startFails = null;
    this.made = [];
  },
  require() {
    this.policy = { on: true, required: true, typedKeys: false };
  },
};

export function policyMock<T extends object>(actual: T) {
  return {
    ...actual,
    recordingPolicy: async (...args: unknown[]) => {
      recording.asked.push(args);
      if (recording.policyFails) throw new Error("no database");
      return { ...recording.policy };
    },
  };
}

export function recorderMock() {
  return {
    startRecording: async (
      subject: Record<string, unknown>,
      onCut: (reason: CutShort) => void,
    ): Promise<LiveRecording> => {
      if (recording.startFails) throw new RecordingError(recording.startFails);
      const fake: FakeRecording = {
        subject,
        data: "",
        end: null,
        discarded: false,
        cut: onCut,
      };
      recording.made.push(fake);
      return {
        id: recording.made.length,
        write: (data) => void (fake.data += data),
        settled: async () => {},
        finish: async (end) => void (fake.end ??= end ?? {}),
        discard: async () => void (fake.discarded = true),
      };
    },
    runningRecorder: () => null,
  };
}
