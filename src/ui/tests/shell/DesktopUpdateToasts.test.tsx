import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import type { DesktopUpdateState } from "@/lib/desktop-updates";

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${JSON.stringify(vars)}` : key,
  }),
}));

const current = vi.hoisted(() => ({ state: null as unknown }));
vi.mock("@/lib/desktop-updates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/desktop-updates")>()),
  useDesktopUpdate: () => current.state,
}));

const { DesktopUpdateProgress, DesktopUpdateToasts } =
  await import("@/shell/DesktopUpdateToasts");

function state(patch: Partial<DesktopUpdateState>): DesktopUpdateState {
  return {
    kind: "auto",
    mode: "prompt",
    currentVersion: "26.12.0",
    status: "downloading",
    version: "26.12.1",
    releaseUrl: null,
    progress: 42,
    transferred: 52_428_800,
    total: 125_829_120,
    bytesPerSecond: 3_145_728,
    error: null,
    ...patch,
  };
}

afterEach(() => {
  cleanup();
  toast.mockReset();
  toast.error.mockReset();
  toast.dismiss.mockReset();
  current.state = null;
});

describe("DesktopUpdateProgress", () => {
  it("draws the bar with percent, size and speed", () => {
    render(<DesktopUpdateProgress state={state({})} />);
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("42");
    expect((bar.firstChild as HTMLElement).style.width).toBe("42%");
    expect(
      screen.getByText(
        '42% | desktopUpdates.downloadedOf {"done":"50 MB","total":"120 MB"} | desktopUpdates.speed {"speed":"3.0 MB"}',
      ),
    ).toBeTruthy();
  });

  it("shows only the percent when an older build sends no bytes", () => {
    render(
      <DesktopUpdateProgress
        state={state({
          transferred: undefined,
          total: undefined,
          bytesPerSecond: undefined,
        })}
      />,
    );
    expect(screen.getByText("42%")).toBeTruthy();
  });

  it("says the file is being checked once it is all there", () => {
    render(
      <DesktopUpdateProgress
        state={state({ progress: 100, bytesPerSecond: null })}
      />,
    );
    expect(screen.getByText("desktopUpdates.checkingDownload")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "100",
    );
  });
});

describe("DesktopUpdateToasts", () => {
  function lastOptions() {
    return toast.mock.calls.at(-1)?.[1] as {
      id: string;
      description: ReactElement<{ state: DesktopUpdateState }>;
      onDismiss?: () => void;
      action?: unknown;
    };
  }

  it("shows the progress toast while an ask first download runs", () => {
    current.state = state({});
    render(<DesktopUpdateToasts />);
    expect(toast).toHaveBeenCalledWith(
      'desktopUpdates.downloading {"version":"26.12.1"}',
      expect.objectContaining({ id: "desktop-update", duration: Infinity }),
    );
    expect(lastOptions().description.props.state.progress).toBe(42);
    expect(lastOptions().action).toBeUndefined();
  });

  it("stays quiet while automatic mode downloads", () => {
    current.state = state({ mode: "automatic" });
    render(<DesktopUpdateToasts />);
    expect(toast).not.toHaveBeenCalled();
  });

  it("follows the progress and then offers the restart", () => {
    current.state = state({ progress: 10 });
    const view = render(<DesktopUpdateToasts />);
    current.state = state({ progress: 80 });
    view.rerender(<DesktopUpdateToasts />);
    expect(lastOptions().description.props.state.progress).toBe(80);

    current.state = state({ status: "downloaded", progress: 100 });
    view.rerender(<DesktopUpdateToasts />);
    expect(toast).toHaveBeenLastCalledWith(
      'desktopUpdates.ready {"version":"26.12.1"}',
      expect.objectContaining({ id: "desktop-update" }),
    );
    expect(toast.dismiss).not.toHaveBeenCalled();
  });

  it("turns the progress toast into an error when the download fails", () => {
    current.state = state({});
    const view = render(<DesktopUpdateToasts />);
    current.state = state({ status: "error", error: "net::ERR_FAILED" });
    view.rerender(<DesktopUpdateToasts />);
    expect(toast.error).toHaveBeenCalledWith(
      "desktopUpdates.downloadFailed",
      expect.objectContaining({
        id: "desktop-update",
        description: "net::ERR_FAILED",
      }),
    );
  });

  it("stays closed after the user closes it", () => {
    current.state = state({ progress: 10 });
    const view = render(<DesktopUpdateToasts />);
    lastOptions().onDismiss?.();
    toast.mockClear();
    current.state = state({ progress: 20 });
    view.rerender(<DesktopUpdateToasts />);
    expect(toast).not.toHaveBeenCalled();
  });
});
