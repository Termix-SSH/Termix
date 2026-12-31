import { describe, expect, it, vi } from "vitest";
import { MetricsSessions } from "../../../features/host-metrics/sessions.js";

function setup() {
  const timers: Array<{ ms: number; run: () => void }> = [];
  const schedule = {
    after: (ms: number, run: () => void) => {
      timers.push({ ms, run });
      return () => {};
    },
  };
  const sessions = new MetricsSessions(schedule as never, {} as never);
  const client = { end: vi.fn(), on: vi.fn() };
  sessions.addPending({ client, sessionId: "s1", totpAttempts: 0 } as never);
  return { sessions, client, timers };
}

describe("a sign in that waits for a code", () => {
  it("is closed when nobody types one", () => {
    const { sessions, client, timers } = setup();
    expect(timers[0].ms).toBe(180_000);
    timers[0].run();
    expect(sessions.getPending("s1")).toBeUndefined();
    expect(client.end).toHaveBeenCalledOnce();
  });

  it("keeps the connection once the code was right", () => {
    const { sessions, client, timers } = setup();
    sessions.dropPending("s1");
    timers[0].run();
    expect(client.end).not.toHaveBeenCalled();
  });
});
