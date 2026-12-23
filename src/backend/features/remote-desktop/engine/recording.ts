import { KEYFRAME_OPCODE } from "../../../../types/session-recording/guacamole.js";
import { encode } from "./protocol.js";
import {
  recordingPolicy,
  REQUIRED_MESSAGE,
} from "../../session-recording/policy.js";
import {
  startRecording,
  type LiveRecording,
  type RecordingSubject,
} from "../../session-recording/recorder.js";
import type { RecordingState } from "../../session-recording/terminal.js";
import {
  failureReason,
  type CutShort,
} from "../../session-recording/writer.js";

/** A full picture this often lets a player seek without reading it all. */
const KEYFRAME_BYTES = 4 * 1024 * 1024;
const KEYFRAME_MS = 10_000;
/** Full pictures stay a small part of the recording. */
const KEYFRAME_SHARE = 8;

/** Tells a browser whether the session is recorded. */
export const RECORDING_OPCODE = "termix-recording";

export function recordingInstruction(state: RecordingState): string {
  return encode(
    RECORDING_OPCODE,
    state.recording ? "1" : "0",
    state.required ? "1" : "0",
    state.cutShort ?? "",
  );
}

/** Asks the worker for the current screen. False when it can't. */
type Snapshot = (done: (data: string | null) => void) => boolean;

interface DesktopRecordingOptions extends RecordingSubject {
  /** The host's own settings, by Guacamole's names. */
  settings: Record<string, string>;
}

/**
 * Records what a session draws in the format Guacamole records, which the player
 * reads. A RustDesk session draws with its encoded video stream.
 */
export class DesktopRecorder {
  state: RecordingState = { recording: false, required: false };
  onState: (state: RecordingState) => void = () => {};
  /** Recording is required and can't go on, so the session has to end. */
  onRefused: (message: string) => void = () => {};

  /** Set for sessions that have no key frames of their own. */
  screen: Snapshot | null = null;

  private live: LiveRecording | null = null;
  private sinceKeyframe = 0;
  private keyframeBytes = 0;
  private keyframeAt = 0;
  private asked = false;
  private wrote = false;
  private ended = false;
  private typedKeys = false;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(private readonly options: DesktopRecordingOptions) {}

  /** Null when it has to be recorded and can't be: refuse the session. */
  static async start(
    options: DesktopRecordingOptions,
  ): Promise<DesktopRecorder | null> {
    const recorder = new DesktopRecorder(options);
    let on: boolean;
    try {
      const policy = await recordingPolicy(
        options.hostId,
        options.settings["recording-include-keys"],
      );
      on = policy.on;
      recorder.typedKeys = policy.typedKeys;
      recorder.state.required = policy.required;
    } catch {
      // It may be one that has to be recorded.
      return null;
    }
    if (on && !(await recorder.begin()) && recorder.state.required) return null;
    return recorder;
  }

  output(data: string): void {
    if (this.live && !this.leftOut("recording-exclude-output")) {
      this.write(data);
      this.sinceKeyframe += data.length;
      this.askKeyframe();
    }
  }

  input(opcode: string, args: string[]): void {
    if (!this.live) return;
    if (opcode === "mouse" && !this.leftOut("recording-exclude-mouse")) {
      this.write(encode("mouse", args[0], args[1], args[2], Date.now()));
    } else if (opcode === "key" && this.typedKeys) {
      this.write(encode("key", args[0], args[1], Date.now()));
    }
  }

  /** Starts or stops by hand. "required" when an admin doesn't allow a stop. */
  setOn(on: boolean, snapshot: Snapshot): Promise<true | "required"> {
    const run = this.queue.then(async () => {
      if (this.ended || on === this.state.recording) return true as const;
      if (!on && this.state.required) return "required" as const;
      if (on) {
        await this.begin(snapshot);
      } else {
        await this.stop();
        this.setState({});
      }
      return true as const;
    });
    this.queue = run.catch(() => {});
    return run;
  }

  /** The session is over. */
  async end(cutShort?: CutShort): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    await this.stop(cutShort);
  }

  /** An admin's "required" wins over what the host leaves out. */
  private leftOut(setting: string): boolean {
    return !this.state.required && this.options.settings[setting] === "true";
  }

  private askKeyframe(): void {
    if (
      this.asked ||
      !this.screen ||
      this.sinceKeyframe <
        Math.max(KEYFRAME_BYTES, this.keyframeBytes * KEYFRAME_SHARE) ||
      Date.now() - this.keyframeAt < KEYFRAME_MS
    ) {
      return;
    }
    const recording = this.live;
    this.asked = true;
    const sent = this.screen((data) => {
      this.asked = false;
      if (data === null || this.live !== recording) return;
      this.write(encode(KEYFRAME_OPCODE) + data);
      this.sinceKeyframe = 0;
      this.keyframeBytes = data.length;
      this.keyframeAt = Date.now();
    });
    if (!sent) this.asked = false;
  }

  private write(data: string): void {
    this.wrote = true;
    this.live?.write(data);
  }

  private setState(next: Partial<RecordingState>): void {
    this.state = { required: this.state.required, recording: false, ...next };
    this.onState(this.state);
  }

  private async begin(snapshot?: Snapshot): Promise<boolean> {
    const { hostId, target, userId, protocol } = this.options;
    let recording: LiveRecording;
    try {
      recording = await startRecording(
        { hostId, target, userId, protocol, format: "guacamole" },
        (reason) => {
          if (this.live !== recording) return;
          this.live = null;
          this.setState({ cutShort: reason });
          if (this.state.required) this.onRefused(REQUIRED_MESSAGE);
        },
      );
    } catch (error) {
      this.setState({ cutShort: failureReason(error) });
      return false;
    }
    this.wrote = false;
    this.sinceKeyframe = 0;
    this.keyframeAt = Date.now();
    const started = snapshot
      ? await new Promise<boolean>((resolve) => {
          const asked = snapshot((data) => {
            if (data !== null && !this.ended) {
              // Right here, so nothing drawn after the screen is missed.
              this.live = recording;
              this.output(data);
            }
            resolve(this.live === recording);
          });
          if (!asked) resolve(false);
        })
      : !this.ended;
    if (!started) {
      await recording.discard();
      return false;
    }
    this.live = recording;
    this.setState({ recording: true });
    return true;
  }

  private async stop(cutShort?: CutShort): Promise<void> {
    const recording = this.live;
    this.live = null;
    if (!recording) return;
    if (this.wrote) await recording.finish({ cutShort });
    else await recording.discard();
  }
}
