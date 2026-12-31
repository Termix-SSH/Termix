import { afterEach, describe, expect, it, vi } from "vitest";
import { createUserEventsClient } from "@/api/user-events";

function setHidden(hidden: boolean) {
  vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
  document.dispatchEvent(new Event("visibilitychange"));
}

/** Streams that stay open until the client lets go of them. */
function openStreams() {
  const open = new Set<AbortSignal>();
  const connect = vi.fn(async (_topics: string[], init: RequestInit) => {
    const signal = init.signal!;
    open.add(signal);
    return {
      ok: true,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          signal.addEventListener("abort", () => {
            open.delete(signal);
            controller.close();
          });
        },
      }),
    } as unknown as Response;
  });
  return { open, connect };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a hidden window's event stream", () => {
  it("closes after a while and opens again when the window shows", async () => {
    vi.useFakeTimers();
    const { open, connect } = openStreams();
    const events = createUserEventsClient({ connect, hiddenMs: 1000 });
    const status = vi.fn();
    events.onStatus(status);
    events.want("jobs");
    await vi.advanceTimersByTimeAsync(0);
    expect(open.size).toBe(1);

    setHidden(true);
    await vi.advanceTimersByTimeAsync(900);
    expect(open.size).toBe(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(open.size).toBe(0);
    expect(status).toHaveBeenLastCalledWith(false);

    // A feature that asks for a topic meanwhile does not wake it.
    events.want("alerts");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(open.size).toBe(0);

    setHidden(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(open.size).toBe(1);
    expect(connect.mock.lastCall![0]).toEqual(["alerts", "jobs"]);
    expect(status).toHaveBeenLastCalledWith(true);
    events.stop();
  });

  it("stays open through a short look at another tab", async () => {
    vi.useFakeTimers();
    const { connect } = openStreams();
    const events = createUserEventsClient({ connect, hiddenMs: 1000 });
    events.want("jobs");
    await vi.advanceTimersByTimeAsync(0);
    setHidden(true);
    await vi.advanceTimersByTimeAsync(500);
    setHidden(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(connect).toHaveBeenCalledTimes(1);
    events.stop();
  });
});
