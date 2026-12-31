import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACK_BATCH_CHARS,
  createFlowAcker,
} from "../../../../features/ssh-terminal/terminal/flow-ack";

afterEach(() => {
  vi.useRealTimers();
});

describe("flow acker (#135)", () => {
  it("acks at once when a batch fills up", () => {
    const send = vi.fn();
    const acker = createFlowAcker(send);
    acker.drawn(ACK_BATCH_CHARS - 1);
    expect(send).not.toHaveBeenCalled();
    acker.drawn(10);
    expect(send).toHaveBeenCalledWith(ACK_BATCH_CHARS + 9);
  });

  it("acks small output after a short delay", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const acker = createFlowAcker(send);
    acker.drawn(5);
    acker.drawn(7);
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(12);
  });

  it("sends nothing after dispose", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const acker = createFlowAcker(send);
    acker.drawn(5);
    acker.dispose();
    vi.advanceTimersByTime(500);
    expect(send).not.toHaveBeenCalled();
  });
});
