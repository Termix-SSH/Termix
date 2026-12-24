import { recordingPolicy, REQUIRED_CODE, REQUIRED_MESSAGE } from "./policy.js";
import {
  startRecording,
  type LiveRecording,
  type RecordingEnd,
} from "./recorder.js";
import { failureReason, type CutShort } from "./writer.js";

/** What a session shows about its recording. */
export interface RecordingState {
  recording: boolean;
  /** An admin requires it, so it can't be stopped. */
  required: boolean;
  /** Why the last recording ended before the session did. */
  cutShort?: CutShort;
}

/** Tells a session's page whether it is recorded. */
export function recordingMessage(state: RecordingState) {
  return {
    type: "recording" as const,
    active: state.recording,
    required: state.required,
    ...(state.cutShort ? { cutShort: state.cutShort } : {}),
  };
}

export interface TerminalRecorder {
  readonly state: RecordingState;
  /** Resolves once it is known whether the session is recorded. */
  readonly decided: Promise<void>;
  output: (data: string) => void;
  input: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  /** Starts or stops by hand. False when an admin requires it. */
  setOn: (on: boolean) => Promise<boolean>;
  /** The session is over. An empty recording is not kept. */
  end: (summary?: RecordingEnd) => Promise<void>;
}

/** Most kept while the settings are read and the file is made. */
const MAX_EARLY_CHARS = 8 * 1024 * 1024;

type CastEvent = [at: number, type: "o" | "i" | "r", data: string];

interface TerminalSubject {
  hostId: number | null;
  target: string;
  userId: string;
  protocol: string;
  cols: number;
  rows: number;
}

interface TerminalOptions extends TerminalSubject {
  onState?: (state: RecordingState) => void;
  /** Recording is required and can't go on, so the session has to end. */
  onRefused: (message: string) => void;
}

/**
 * Records one terminal session as an asciicast. Every call returns right
 * away: until it is known whether to record, what happens is kept back.
 */
export function recordTerminal(options: TerminalOptions): TerminalRecorder {
  let { cols, rows } = options;
  let state: RecordingState = { recording: false, required: false };
  let typedKeys = false;
  let ended = false;
  let live: LiveRecording | null = null;
  let hasOutput = false;
  let startedAt = Date.now();
  // Null once nothing waits for a decision.
  let early: CastEvent[] | null = [];
  let earlyChars = 0;

  const setState = (next: Partial<RecordingState>) => {
    state = { required: state.required, recording: false, ...next };
    options.onState?.(state);
  };

  const refuse = () => {
    if (!ended) options.onRefused(REQUIRED_MESSAGE);
  };

  const stopKeeping = () => {
    early = null;
    earlyChars = 0;
  };

  function add([at, type, data]: CastEvent): void {
    if (type === "i" && !typedKeys) return;
    if (type === "o") hasOutput = true;
    const seconds = Math.max(0, (at - startedAt) / 1000);
    live?.write(`${JSON.stringify([seconds, type, data])}\n`);
  }

  function take(type: CastEvent[1], data: string): void {
    if (ended || !data) return;
    const event: CastEvent = [Date.now(), type, data];
    if (live) {
      add(event);
    } else if (early) {
      early.push(event);
      earlyChars += data.length;
      if (earlyChars > MAX_EARLY_CHARS) {
        early = [];
        earlyChars = 0;
      }
    }
  }

  async function begin(): Promise<void> {
    const size = { cols, rows };
    hasOutput = false;
    early ??= [];
    startedAt = early[0]?.[0] ?? Date.now();
    let recording: LiveRecording;
    try {
      recording = await startRecording(
        {
          hostId: options.hostId,
          target: options.target,
          userId: options.userId,
          protocol: options.protocol,
          format: "asciicast",
          startedAt,
        },
        (reason) => {
          if (live !== recording) return;
          live = null;
          setState({ cutShort: reason });
          if (state.required) refuse();
        },
      );
    } catch (error) {
      stopKeeping();
      setState({ cutShort: failureReason(error) });
      if (state.required) refuse();
      return;
    }
    const waiting = early ?? [];
    stopKeeping();
    if (ended) {
      await recording.discard();
      return;
    }
    live = recording;
    recording.write(
      `${JSON.stringify({
        version: 2,
        width: size.cols,
        height: size.rows,
        timestamp: Math.floor(startedAt / 1000),
        title: options.target,
        env: { TERM: "xterm-256color", SHELL: "/bin/sh" },
      })}\n`,
    );
    waiting.forEach(add);
    setState({ recording: true });
  }

  async function decide(): Promise<void> {
    let on: boolean;
    try {
      const policy = await recordingPolicy(options.hostId);
      on = policy.on;
      typedKeys = policy.typedKeys;
      state = { ...state, required: policy.required };
    } catch {
      // It may be one that has to be recorded.
      stopKeeping();
      state = { ...state, required: true };
      return refuse();
    }
    if (on && !ended) await begin();
    else stopKeeping();
  }

  const decided = decide();
  // One start or stop at a time.
  let queue: Promise<unknown> = decided;

  async function stop(summary?: RecordingEnd): Promise<void> {
    const recording = live;
    live = null;
    if (!recording) return;
    if (hasOutput) await recording.finish(summary);
    else await recording.discard();
  }

  return {
    get state() {
      return state;
    },
    decided,
    output: (data) => take("o", data),
    input: (data) => take("i", data),
    resize(nextCols, nextRows) {
      if (nextCols === cols && nextRows === rows) return;
      cols = nextCols;
      rows = nextRows;
      take("r", `${cols}x${rows}`);
    },
    setOn(on) {
      const run = queue.then(async () => {
        if (ended || on === state.recording) return true;
        if (!on && state.required) return false;
        if (on) {
          await begin();
        } else {
          await stop();
          setState({});
        }
        return true;
      });
      queue = run.catch(() => {});
      return run;
    },
    async end(summary) {
      if (ended) return;
      // What came in before the decision still counts.
      await queue;
      if (ended) return;
      ended = true;
      await stop(summary);
    },
  };
}

/**
 * The same for a terminal that lives and dies with one socket. Null when it
 * has to be recorded and can't be; the page was told and the socket ended.
 */
export async function recordSocketTerminal(
  subject: TerminalSubject,
  send: (message: object) => void,
  end: () => void,
): Promise<TerminalRecorder | null> {
  let refused = false;
  const recorder = recordTerminal({
    ...subject,
    onState: (state) => send(recordingMessage(state)),
    onRefused: (message) => {
      refused = true;
      send({ type: "error", code: REQUIRED_CODE, message });
      end();
    },
  });
  await recorder.decided;
  return refused ? null : recorder;
}

/** Answers a page that starts or stops the recording by hand. */
export async function setRecording(
  recorder: TerminalRecorder | null | undefined,
  on: unknown,
  send: (message: object) => void,
): Promise<void> {
  if (!recorder) return;
  await recorder.setOn(on === true);
  send(recordingMessage(recorder.state));
}
