import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const translate = vi.hoisted(() => (key: string) => key);
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: translate }),
}));

import { LogPane } from "@/features/docker/components/LogPane";

it("shows the logs last asked for when an older answer comes late", async () => {
  const answers: ((text: string) => void)[] = [];
  const load = vi.fn(
    (_options: { tail?: number; timestamps: boolean }) =>
      new Promise<string>((resolve) => answers.push(resolve)),
  );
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
