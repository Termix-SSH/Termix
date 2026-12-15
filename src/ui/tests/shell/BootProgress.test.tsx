import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { BootProgress } from "../../shell/BootProgress";
import {
  resetColdBoot,
  trackColdBoot,
} from "../../plugin-host/frames/cold-boot";

function boots(count: number) {
  const done: Array<() => void> = [];
  for (let i = 0; i < count; i++) {
    trackColdBoot(
      new Promise<void>((resolve) => {
        done.push(resolve);
      }),
    );
  }
  return done;
}

afterEach(() => {
  cleanup();
  resetColdBoot();
});

describe("BootProgress", () => {
  it("shows only while many plugins start", async () => {
    let done: Array<() => void> = [];
    act(() => {
      done = boots(6);
    });
    render(<BootProgress />);
    expect(screen.getByText("plugins.firstLoad.title")).toBeTruthy();
    await act(async () => {
      for (const finish of done) finish();
    });
    expect(screen.queryByText("plugins.firstLoad.title")).toBeNull();
  });

  it("stays hidden for a few plugins", () => {
    act(() => void boots(3));
    render(<BootProgress />);
    expect(screen.queryByText("plugins.firstLoad.title")).toBeNull();
  });
});
