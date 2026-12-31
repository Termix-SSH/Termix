import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({ logs: vi.fn() }));
vi.mock("@/diagnostics/diagnostics-api", () => ({ getServerLogs: m.logs }));

import { ServerLogsView } from "@/diagnostics/ServerLogsView";

const line = (seq: number, text: string) => ({
  seq,
  at: "",
  level: "info",
  text,
});
const answer = (latest: number, boot: unknown[], recent: unknown[] = []) => ({
  boot,
  recent,
  latest,
  droppedBefore: null,
});
const wait = () => act(() => vi.advanceTimersByTimeAsync(2000));

beforeEach(() => {
  vi.useFakeTimers();
  m.logs.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ServerLogsView", () => {
  it("adds new lines while the server still fills its first ones", async () => {
    m.logs
      .mockResolvedValueOnce(answer(1, [line(1, "one")]))
      .mockResolvedValue(answer(2, []))
      .mockResolvedValueOnce(answer(2, [line(2, "two")]));
    render(<ServerLogsView />);
    await wait();
    expect(screen.getByText("one")).toBeTruthy();
    expect(screen.getByText("two")).toBeTruthy();
  });

  it("starts over after the server restarted", async () => {
    m.logs
      .mockResolvedValueOnce(answer(50, [line(50, "old")]))
      .mockResolvedValueOnce(answer(3, []))
      .mockResolvedValue(answer(3, []))
      .mockResolvedValueOnce(answer(3, [line(3, "new")]));
    render(<ServerLogsView />);
    await wait();
    await wait();
    expect(m.logs).toHaveBeenLastCalledWith({ after: undefined });
    expect(screen.getByText("new")).toBeTruthy();
    expect(screen.queryByText("old")).toBeNull();
  });
});
