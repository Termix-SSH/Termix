import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recording } from "../../fixtures/recording.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

const { recordSocketTerminal, recordTerminal, setRecording } =
  await import("../../../features/session-recording/terminal.js");

const onState = vi.fn();
const onRefused = vi.fn();
const start = () =>
  recordTerminal({
    hostId: 1,
    target: "web-1",
    userId: "user-1",
    protocol: "ssh",
    cols: 80,
    rows: 24,
    onState,
    onRefused,
  });

beforeEach(() => {
  recording.reset();
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

const lines = (index = 0) =>
  recording.made[index].data
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

describe("a terminal recording", () => {
  it("is an asciicast that includes what came before it was decided", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 22, 10) });
    recording.policy.on = true;
    const session = start();
    session.output("$ ");
    session.input("typed");
    await session.decided;
    vi.advanceTimersByTime(1500);
    session.resize(120, 40);
    session.resize(120, 40);
    session.output("ls\r\n");
    await session.end({ terminatedByOwner: true });
    session.output("late");

    expect(lines()).toEqual([
      {
        version: 2,
        width: 80,
        height: 24,
        timestamp: Date.UTC(2026, 11, 22, 10) / 1000,
        title: "web-1",
        env: { TERM: "xterm-256color", SHELL: "/bin/sh" },
      },
      [0, "o", "$ "],
      [1.5, "r", "120x40"],
      [1.5, "o", "ls\r\n"],
    ]);
    expect(recording.made[0].end).toEqual({ terminatedByOwner: true });
    expect(onState).toHaveBeenLastCalledWith({
      recording: true,
      required: false,
    });
  });

  it("keeps typed keys only when that was chosen", async () => {
    recording.policy = { on: true, required: true, typedKeys: true };
    const session = start();
    await session.decided;
    session.output("$ ");
    session.input("secret");
    await session.end();
    expect(lines().map((l) => l[1])).toContain("i");
  });

  it("is not made when it is off", async () => {
    const session = start();
    session.output("a");
    await session.decided;
    session.output("b");
    await session.end();
    expect(recording.made).toEqual([]);
    expect(onState).not.toHaveBeenCalled();
  });

  it("is dropped when nothing was ever shown", async () => {
    recording.policy.on = true;
    const session = start();
    await session.decided;
    await session.end();
    expect(recording.made[0].discarded).toBe(true);
  });

  it("does not outgrow memory while it is decided", async () => {
    recording.policy.on = true;
    const session = start();
    for (let i = 0; i < 9; i++) session.output("x".repeat(1024 * 1024));
    session.output("tail");
    await session.decided;
    await session.end();
    expect(recording.made[0].data.length).toBeLessThan(1024 * 1024);
    expect(recording.made[0].data).toContain("tail");
  });
});

describe("starting and stopping by hand", () => {
  it("makes one recording for each time", async () => {
    const session = start();
    await session.decided;
    session.output("before");
    expect(await session.setOn(true)).toBe(true);
    session.output("one");
    await session.setOn(true);
    await session.setOn(false);
    session.output("between");
    await session.setOn(true);
    session.output("two");
    await session.end();
    expect(recording.made).toHaveLength(2);
    expect(recording.made[0].data).toContain("one");
    expect(recording.made[0].data).not.toMatch(/before|between/);
    expect(recording.made[0].end).toEqual({});
    expect(recording.made[1].data).toContain("two");
    expect(await session.setOn(true)).toBe(true);
    expect(recording.made).toHaveLength(2);
  });

  it("can't stop one an admin requires", async () => {
    recording.require();
    const session = start();
    await session.decided;
    const send = vi.fn();
    await setRecording(session, false, send);
    expect(send).toHaveBeenCalledWith({
      type: "recording",
      active: true,
      required: true,
    });
    expect(recording.made[0].end).toBeNull();
    await setRecording(null, true, send);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("a recording that can't go on", () => {
  it("leaves the session alone when it is not required", async () => {
    recording.policy.on = true;
    const session = start();
    await session.decided;
    session.output("a");
    recording.made[0].cut("diskFull");
    expect(session.state).toEqual({
      recording: false,
      required: false,
      cutShort: "diskFull",
    });
    expect(onRefused).not.toHaveBeenCalled();
    session.output("b");
    // Can be started again by hand.
    await session.setOn(true);
    expect(recording.made).toHaveLength(2);
    // A late word from the first one changes nothing.
    recording.made[0].cut("failed");
    expect(session.state.recording).toBe(true);
  });

  it("ends the session when it is required", async () => {
    recording.require();
    const session = start();
    await session.decided;
    recording.made[0].cut("diskFull");
    expect(onRefused).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("requires recording"),
    );
  });

  it("refuses a session that has to be recorded and can't", async () => {
    recording.require();
    recording.startFails = "diskFull";
    const session = start();
    await session.decided;
    expect(onRefused).toHaveBeenCalledOnce();
    expect(session.state.cutShort).toBe("diskFull");
  });

  it("refuses when the settings can't be read", async () => {
    recording.policyFails = true;
    const session = start();
    session.output("a");
    await session.decided;
    expect(onRefused).toHaveBeenCalledOnce();
    expect(session.state.required).toBe(true);
    expect(recording.made).toEqual([]);
  });
});

describe("a terminal on one socket", () => {
  const subject = {
    hostId: null,
    target: "COM3",
    userId: "user-1",
    protocol: "serial",
    cols: 80,
    rows: 24,
  };

  it("tells the page that it is recorded", async () => {
    recording.policy.on = true;
    const send = vi.fn();
    const session = await recordSocketTerminal(subject, send, vi.fn());
    expect(session?.state.recording).toBe(true);
    expect(send).toHaveBeenCalledWith({
      type: "recording",
      active: true,
      required: false,
    });
  });

  it("ends the socket when it is required and can't be made", async () => {
    recording.require();
    recording.startFails = "failed";
    const send = vi.fn();
    const end = vi.fn();
    expect(await recordSocketTerminal(subject, send, end)).toBeNull();
    expect(send).toHaveBeenLastCalledWith({
      type: "error",
      code: "RECORDING_REQUIRED",
      message: expect.any(String),
    });
    expect(end).toHaveBeenCalledOnce();
  });
});
