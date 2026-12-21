import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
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
const job = vi.hoisted(() => ({
  update: vi.fn(),
  done: vi.fn(),
  fail: vi.fn(),
  stopped: vi.fn(),
}));
const startLocal = vi.hoisted(() => vi.fn(() => ({ id: "local-1", ...job })));
vi.mock("@/jobs", () => ({ jobsStore: () => ({ startLocal }) }));
vi.mock("@/lib/desktop-updates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/desktop-updates")>()),
  useDesktopUpdate: () => current.state,
}));

const { DesktopUpdateToasts } = await import("@/shell/DesktopUpdateToasts");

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
  startLocal.mockClear();
  for (const fn of Object.values(job)) fn.mockReset();
});

describe("DesktopUpdateToasts", () => {
  it("runs an ask first download as a job, not a toast", () => {
    current.state = state({});
    render(<DesktopUpdateToasts />);
    expect(startLocal).toHaveBeenCalledWith({
      kind: "desktop-update",
      title: {
        key: "jobs.title.desktopUpdate",
        params: { version: "26.12.1" },
      },
    });
    expect(job.update).toHaveBeenCalledWith({
      percent: 42,
      progress: { done: 52_428_800, total: 125_829_120, unit: "bytes" },
    });
    expect(toast).not.toHaveBeenCalled();
  });

  it("stays quiet while automatic mode downloads", () => {
    current.state = state({ mode: "automatic" });
    render(<DesktopUpdateToasts />);
    expect(startLocal).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("follows the progress in one job and then offers the restart", () => {
    current.state = state({ progress: 10 });
    const view = render(<DesktopUpdateToasts />);
    current.state = state({ progress: 80 });
    view.rerender(<DesktopUpdateToasts />);
    expect(startLocal).toHaveBeenCalledTimes(1);
    expect(job.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ percent: 80 }),
    );

    current.state = state({ status: "downloaded", progress: 100 });
    view.rerender(<DesktopUpdateToasts />);
    expect(job.done).toHaveBeenCalled();
    expect(toast).toHaveBeenLastCalledWith(
      'desktopUpdates.ready {"version":"26.12.1"}',
      expect.objectContaining({ id: "desktop-update" }),
    );
  });

  it("marks the job failed when the download fails", () => {
    current.state = state({});
    const view = render(<DesktopUpdateToasts />);
    current.state = state({ status: "error", error: "net::ERR_FAILED" });
    view.rerender(<DesktopUpdateToasts />);
    expect(job.fail).toHaveBeenCalledWith({
      key: "jobs.detail.downloadFailed",
    });
    expect(toast.error).not.toHaveBeenCalled();
  });
});
