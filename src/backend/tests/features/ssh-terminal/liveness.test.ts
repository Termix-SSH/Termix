import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLivenessCheck } from "../../../features/ssh-terminal/liveness.js";
import { TerminalSessionManager } from "../../../features/ssh-terminal/session-manager.js";
import { recordTerminal } from "../../../features/session-recording/terminal.js";

vi.mock("../../../features/session-recording/policy.js", async (original) =>
  (await import("../../fixtures/recording.js")).policyMock(await original()),
);
vi.mock("../../../features/session-recording/recorder.js", async () =>
  (await import("../../fixtures/recording.js")).recorderMock(),
);

const timing = { quietMs: 100, replyMs: 500, restMs: 1000 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createLivenessCheck (#123)", () => {
  it("leaves a host alone while it echoes what was typed", () => {
    const probe = vi.fn();
    const lost = vi.fn();
    const check = createLivenessCheck(probe, lost, timing);
    check.input();
    vi.advanceTimersByTime(50);
    check.output();
    vi.advanceTimersByTime(5000);
    expect(probe).not.toHaveBeenCalled();
    expect(lost).not.toHaveBeenCalled();
  });

  it("asks a quiet host once and rests after it answers", () => {
    const probe = vi.fn((answered: () => void) => answered());
    const lost = vi.fn();
    const check = createLivenessCheck(probe, lost, timing);
    check.input();
    vi.advanceTimersByTime(100);
    expect(probe).toHaveBeenCalledTimes(1);
    check.input();
    vi.advanceTimersByTime(600);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(lost).not.toHaveBeenCalled();
  });

  it("calls the link lost when the host never answers", () => {
    const lost = vi.fn();
    const check = createLivenessCheck(() => {}, lost, timing);
    check.input();
    vi.advanceTimersByTime(100 + 499);
    expect(lost).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it("counts output during the wait as an answer", () => {
    const lost = vi.fn();
    const check = createLivenessCheck(() => {}, lost, timing);
    check.input();
    vi.advanceTimersByTime(150);
    check.output();
    vi.advanceTimersByTime(5000);
    expect(lost).not.toHaveBeenCalled();
  });
});

describe("a session whose host went away without closing", () => {
  it("tells the client the connection is lost and ends the session", () => {
    const manager = new TerminalSessionManager({
      log: { info() {}, success() {}, warn: vi.fn(), error() {} } as never,
      getTimeoutMinutes: () => 30,
      record: recordTerminal,
      livenessTiming: timing,
    });
    const conn = { exec: vi.fn(), destroy: vi.fn(), end: vi.fn() };
    const stream = { end: vi.fn(), write: vi.fn() };
    const ws = { readyState: 1, send: vi.fn(), close: vi.fn() };
    const id = manager.createSession("u1", 9, "testing", 80, 24);
    manager.setSSHState(id, conn as never, stream as never);
    manager.attachWs(id, "u1", ws as never);

    manager.bufferInput(id, "\r");
    vi.advanceTimersByTime(100 + 500);

    expect(conn.exec).toHaveBeenCalledTimes(1);
    const sent = ws.send.mock.calls.map(([raw]) => JSON.parse(String(raw)));
    expect(sent).toContainEqual({
      type: "disconnected",
      message: "Connection lost",
    });
    expect(conn.destroy).toHaveBeenCalled();
    expect(manager.getSession(id)).toBeNull();
    manager.destroyAll();
  });
});
