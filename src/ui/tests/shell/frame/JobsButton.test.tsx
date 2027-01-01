import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ClientJob } from "@/jobs/store";

const m = vi.hoisted(() => ({
  jobs: [] as ClientJob[],
  act: vi.fn(async () => undefined),
  openSingletonTab: vi.fn(),
  setSpeed: vi.fn(async () => undefined),
  invokeAction: vi.fn(async () => undefined),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key} ${JSON.stringify(opts)}` : key,
  }),
}));
vi.mock("@/registry/action-registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invokeAction: m.invokeAction,
}));
vi.mock("@/jobs/index", () => ({
  useAppJobs: () => m.jobs,
  jobsStore: () => ({ act: m.act, setSpeed: m.setSpeed }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    callbacks: { openTab: vi.fn(), openSingletonTab: m.openSingletonTab },
    hosts: { list: [] },
  })),
}));

import {
  JobsButton,
  JobsIndicator,
  JobsStatus,
} from "@/shell/frame/JobsButton";

function job(id: string, patch: Partial<ClientJob> = {}): ClientJob {
  const long = Date.now() - 10_000;
  return {
    id,
    kind: "file-copy",
    title: { key: "jobs.title.copying", params: { name: id } },
    detail: null,
    hostIds: [1],
    state: "running",
    percent: 40,
    progress: null,
    paused: false,
    seen: false,
    can: { stop: true },
    link: null,
    startedAt: new Date(long).toISOString(),
    endedAt: null,
    local: false,
    receivedAt: long,
    endedReceivedAt: null,
    ...patch,
  } as unknown as ClientJob;
}

afterEach(() => {
  cleanup();
  m.jobs = [];
  m.act.mockClear();
});

describe("jobs in the bottom bar", () => {
  it("tells a screen reader about the state of a job, not its percent", () => {
    const { rerender } = render(<JobsStatus />);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");
    m.jobs = [job("a")];
    rerender(<JobsStatus />);
    const said = screen.getByRole("status").textContent;
    expect(said).toContain("jobs.state.running");
    m.jobs = [job("a", { percent: 80 })];
    rerender(<JobsStatus />);
    expect(screen.getByRole("status").textContent).toBe(said);
    m.jobs = [job("a", { state: "failed" })];
    rerender(<JobsStatus />);
    expect(screen.getByRole("status").textContent).toContain(
      "jobs.state.failed",
    );
  });

  it("opens the shared bar menu with one entry per job", () => {
    m.jobs = [
      job("a"),
      job("b", {
        state: "done",
        can: { stop: false, retry: false, cleanup: false },
      }),
    ];
    render(<JobsButton />);
    fireEvent.click(screen.getByRole("button"));
    const menu = screen.getByRole("dialog");
    expect(menu.dataset.slot).toBe("bar-menu");
    expect(menu.querySelectorAll("[data-slot=bar-menu-entry]")).toHaveLength(2);
    fireEvent.click(screen.getAllByText("jobs.action.stop")[0]);
    expect(m.act).toHaveBeenCalledWith("a", "stop");
  });

  it("shows the running job next to one that failed, which has no percent", () => {
    const failed = job("old", {
      state: "failed",
      percent: 100,
      endedReceivedAt: Date.now(),
    });
    m.jobs = [failed];
    const { rerender } = render(<JobsButton />);
    const text = () => screen.getByRole("button").textContent;
    expect(text()).toContain("jobs.bar.failed");
    expect(text()).not.toContain("%");
    m.jobs = [failed, job("site")];
    rerender(<JobsButton phone={false} />);
    expect(text()).toContain("jobs.bar.failed");
    expect(text()).toMatch(/\| .*site.* 40%/);
  });

  it("does not call a job the user stopped a failed one", () => {
    m.jobs = [
      job("x", { state: "stopped", endedReceivedAt: Date.now() - 1000 }),
    ];
    render(<JobsButton />);
    const button = screen.getByRole("button");
    expect(button.textContent).toContain("jobs.state.stopped");
    expect(button.textContent).not.toContain("jobs.bar.failed");
    fireEvent.click(button);
    expect(m.act).toHaveBeenCalledWith("x", "seen");
  });

  it("shows all of the reason a job failed", () => {
    const detail = { key: "why" };
    m.jobs = [job("a", { state: "failed", detail }), job("b", { detail })];
    render(<JobsButton />);
    fireEvent.click(screen.getByRole("button"));
    const cut = (text: string) =>
      screen.getByText(text).classList.contains("truncate");
    expect(cut("jobs.state.failed, why")).toBe(false);
    expect(cut("jobs.state.running, why")).toBe(true);
  });

  it("lets a running transfer have its own speed", async () => {
    m.jobs = [job("a", { speedLimit: null }), job("b")];
    render(<JobsButton />);
    fireEvent.click(screen.getByRole("button"));
    const speeds = await screen.findAllByText("jobSpeed.speed");
    expect(speeds).toHaveLength(1);
    fireEvent.keyDown(speeds[0], { key: "Enter" });
    m.setSpeed.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(await screen.findByText(/"2(\.0+)? MB"/));
    expect(m.setSpeed).toHaveBeenLastCalledWith("a", 2 * 1024 * 1024);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.keyDown(screen.getByText("jobSpeed.speed"), { key: "Enter" });
    fireEvent.click(await screen.findByText("jobSpeed.none"));
    expect(m.setSpeed).toHaveBeenLastCalledWith("a", 0);
  });

  it("passes the page new data on each click, so it opens again", () => {
    const link = { tabType: "credentials", data: { changeId: "c1" } };
    m.jobs = [job("a", { link })];
    render(<JobsButton />);
    for (let click = 0; click < 2; click++) {
      fireEvent.click(screen.getAllByRole("button")[0]);
      fireEvent.click(screen.getByText("frame.open"));
    }
    const [first, second] = m.openSingletonTab.mock.calls.map((c) => c[1].data);
    expect(second).toEqual(link.data);
    expect(second).not.toBe(first);
  });

  it("runs the action a job links to", () => {
    const link = {
      tabType: "",
      action: "host-metrics.upkeepRun",
      data: { runId: "r" },
    };
    m.jobs = [job("a", { link })];
    render(<JobsButton />);
    fireEvent.click(screen.getAllByRole("button")[0]);
    fireEvent.click(screen.getByText("frame.open"));
    expect(m.invokeAction).toHaveBeenCalledWith(link.action, link.data);
  });

  it("shows nothing when no job runs", () => {
    const { container } = render(<JobsButton />);
    expect(container.innerHTML).toBe("");
  });
});

describe("jobs indicator with the bottom bar off", () => {
  it("is hidden while nothing runs", () => {
    render(<JobsIndicator />);
    expect(screen.queryByTestId("jobs-indicator")).toBeNull();
  });

  it("shows a running job and opens the same jobs menu", () => {
    m.jobs = [job("a")];
    render(<JobsIndicator />);
    const button = screen.getByTestId("jobs-indicator");
    expect(button.getAttribute("aria-label")).toContain("jobs.title.copying");
    fireEvent.click(button);
    expect(screen.getByRole("dialog").dataset.slot).toBe("bar-menu");
  });

  it("turns red for a failed job and marks it seen once opened", () => {
    m.jobs = [
      job("x", { state: "failed", endedReceivedAt: Date.now() - 1000 }),
    ];
    render(<JobsIndicator />);
    const button = screen.getByTestId("jobs-indicator");
    expect(button.className).toContain("text-error");
    fireEvent.click(button);
    expect(m.act).toHaveBeenCalledWith("x", "seen");
  });
});
