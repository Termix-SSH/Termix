import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const translate = vi.hoisted(() => (key: string) => key);
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: translate }),
}));

import { LogPane, type LogRequest } from "@/features/docker/components/LogPane";

function slowLoad() {
  const answers: ((logs: string, truncated?: boolean) => void)[] = [];
  const load = vi.fn(
    (_options: LogRequest) =>
      new Promise<{ logs: string; truncated?: boolean }>((resolve) =>
        answers.push((logs, truncated) => resolve({ logs, truncated })),
      ),
  );
  return { load, answers };
}

const pane = (load: ReturnType<typeof slowLoad>["load"]) =>
  render(
    <LogPane
      load={load}
      fileName="a.log"
      tails={[100]}
      defaultTail={100}
      failedKey="failed"
    />,
  );

afterEach(() => vi.useRealTimers());

it("shows the logs last asked for when an older answer comes late", async () => {
  const { load, answers } = slowLoad();
  render(
    <LogPane
      load={load}
      fileName="a.log"
      tails={[100]}
      defaultTail={100}
      timestamps
      failedKey="failed"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "docker.timestamps" }));
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () => answers[1]("12:00 new line"));
  await act(async () => answers[0]("old line"));
  expect(screen.getByText(/new line/)).toBeTruthy();
  expect(screen.queryByText(/old line/)).toBeNull();
});

it("waits for a slow answer instead of asking again", async () => {
  vi.useFakeTimers();
  const { load, answers } = slowLoad();
  pane(load);
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => answers[0]("slow line"));
  expect(screen.getByText("slow line")).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(load).toHaveBeenCalledTimes(2);
});

it("draws only the newest lines of a very long log and says so", async () => {
  const { load, answers } = slowLoad();
  pane(load);
  const lines = Array.from({ length: 6000 }, (_, index) => `line ${index}`);
  await act(async () => answers[0](lines.join("\n"), true));
  expect(screen.queryByText("line 999")).toBeNull();
  expect(screen.getByText("line 1000")).toBeTruthy();
  expect(screen.getByText("line 5999")).toBeTruthy();
  expect(screen.getByText("docker.logsNewestShown")).toBeTruthy();
  expect(screen.getByText("docker.logsTooLarge")).toBeTruthy();
});
