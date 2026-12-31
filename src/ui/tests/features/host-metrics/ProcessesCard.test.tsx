import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import type { ServerMetrics } from "../../../../types/host-metrics/metrics";

const h = vi.hoisted(() => ({
  confirm: vi.fn(async () => true),
  managerPost: vi.fn(),
  copy: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  host: null as null | Record<string, unknown>,
}));

vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
  useHost: () => h.host,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock("@/features/host-metrics/host-metrics-api", () => ({
  useHostMetricsApi: () => ({ managerPost: h.managerPost }),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => h.confirm,
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: h.copy }));
vi.mock("sonner", () => ({ toast: h.toast }));
import { setCarefulHosts } from "@/lib/careful-hosts";
import { ProcessesCard } from "@/features/host-metrics/cards/ProcessesCard";

const p = (pid: string, cpu: string, command: string, ppid = "1") => ({
  pid,
  ppid,
  state: "S",
  cpu,
  mem: "1",
  user: "",
  command,
});
const metrics = (top: ReturnType<typeof p>[]) =>
  ({
    processes: { total: top.length, running: 1, top },
  }) as unknown as ServerMetrics;

async function pick(row: HTMLElement, name: string) {
  fireEvent.keyDown(
    within(row).getByRole("button", { name: "common.moreActions" }),
    { key: "Enter" },
  );
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

const commands = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent ?? "");

beforeEach(() => {
  h.confirm.mockReset().mockResolvedValue(true);
  h.managerPost.mockReset().mockResolvedValue({ ok: true });
  h.toast.success.mockReset();
  h.toast.error.mockReset();
  h.copy.mockReset();
  h.host = null;
});
afterEach(cleanup);

describe("ProcessesCard", () => {
  it.each([
    ["view", false],
    ["edit", true],
  ])("offers signals on a %s share: %s", async (permissionLevel, offered) => {
    h.host = { id: 4, enableSsh: true, isShared: true, permissionLevel };
    render(<ProcessesCard hostId={4} metrics={metrics([p("5", "1", "a")])} />);
    fireEvent.keyDown(
      within(screen.getAllByRole("row")[1]).getByRole("button", {
        name: "common.moreActions",
      }),
      { key: "Enter" },
    );
    await screen.findByRole("menuitem", {
      name: "hostMetrics.process.copyPid",
    });
    expect(
      screen.queryByRole("menuitem", {
        name: "hostMetrics.process.signal.KILL",
      }) !== null,
    ).toBe(offered);
  });

  it("says in its question that the host is marked", async () => {
    setCarefulHosts([{ id: 4, name: "prod", careful: true }]);
    render(<ProcessesCard hostId={4} metrics={metrics([p("5", "1", "a")])} />);
    await pick(
      screen.getAllByRole("row")[1],
      "hostMetrics.process.signal.KILL",
    );
    await waitFor(() => expect(h.managerPost).toHaveBeenCalled());
    expect(h.confirm).toHaveBeenCalledTimes(1);
    expect(h.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ warning: expect.any(String) }),
    );
    setCarefulHosts([]);
  });

  it("keeps the search box when the list shrinks, so a filter can always be cleared", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      p(String(i + 10), "1", "svc" + i),
    );
    const { rerender } = render(<ProcessesCard metrics={metrics(many)} />);
    fireEvent.change(screen.getByLabelText("hostMetrics.processesSearch"), {
      target: { value: "svc19" },
    });
    rerender(<ProcessesCard metrics={metrics(many.slice(0, 5))} />);
    expect(screen.getByLabelText("hostMetrics.processesSearch")).toHaveValue(
      "svc19",
    );
    expect(
      screen.getByText("hostMetrics.processesNoMatch"),
    ).toBeInTheDocument();
  });

  it("sorts by CPU first and by the header the user clicks", () => {
    render(
      <ProcessesCard
        metrics={metrics([p("5", "1", "low"), p("3", "9", "high")])}
      />,
    );
    const cpu = screen.getByRole("columnheader", {
      name: /hostMetrics.processesCpu/,
    });
    expect(cpu).toHaveAttribute("aria-sort", "descending");
    expect(commands()[0]).toContain("high");
    fireEvent.click(
      screen.getByRole("button", { name: "hostMetrics.processesPid" }),
    );
    expect(
      screen.getByRole("columnheader", { name: /hostMetrics.processesPid/ }),
    ).toHaveAttribute("aria-sort", "ascending");
    expect(cpu).not.toHaveAttribute("aria-sort", "descending");
    expect(commands()[0]).toContain("high");
    expect(commands()[1]).toContain("low");
  });

  it("shows children under their parent in tree view", () => {
    render(
      <ProcessesCard
        metrics={metrics([
          p("10", "1", "parent"),
          p("20", "9", "other"),
          p("11", "0", "child", "10"),
        ])}
      />,
    );
    expect(commands().map((c) => c.replace(/[^a-z]/g, ""))).toEqual([
      "other",
      "parent",
      "child",
    ]);
    fireEvent.click(
      screen.getByRole("radio", { name: "hostMetrics.processesTree" }),
    );
    const order = commands().map((c) => c.replace(/[^a-z]/g, ""));
    expect(order.indexOf("child")).toBe(order.indexOf("parent") + 1);
  });

  it("sends a signal after the user confirms it", async () => {
    render(
      <ProcessesCard metrics={metrics([p("42", "1", "nginx")])} hostId={7} />,
    );
    await pick(
      screen.getAllByRole("row")[1],
      "hostMetrics.process.signal.KILL",
    );
    await waitFor(() => expect(h.managerPost).toHaveBeenCalled());
    expect(h.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ destructive: true }),
    );
    expect(h.managerPost).toHaveBeenCalledWith(7, "process-signal", {
      pid: 42,
      signal: "KILL",
      name: "nginx",
    });
    await waitFor(() => expect(h.toast.success).toHaveBeenCalled());
  });

  it("sends nothing when the user says no", async () => {
    h.confirm.mockResolvedValue(false);
    render(
      <ProcessesCard metrics={metrics([p("42", "1", "nginx")])} hostId={7} />,
    );
    await pick(screen.getAllByRole("row")[1], "hostMetrics.process.signal.HUP");
    await waitFor(() => expect(h.confirm).toHaveBeenCalled());
    expect(h.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ destructive: false }),
    );
    expect(h.managerPost).not.toHaveBeenCalled();
  });

  it("shows the host's error when the signal fails", async () => {
    h.managerPost.mockResolvedValue({ ok: false, error: "gone" });
    render(
      <ProcessesCard metrics={metrics([p("42", "1", "nginx")])} hostId={7} />,
    );
    await pick(
      screen.getAllByRole("row")[1],
      "hostMetrics.process.signal.TERM",
    );
    await waitFor(() =>
      expect(h.toast.error).toHaveBeenCalledWith("hostMetrics.process.failed", {
        description: "gone",
      }),
    );
  });

  it("copies the process id", async () => {
    render(<ProcessesCard metrics={metrics([p("42", "1", "nginx")])} />);
    await pick(screen.getAllByRole("row")[1], "hostMetrics.process.copyPid");
    expect(h.copy).toHaveBeenCalledWith("42");
  });
});

describe("processes of a Windows host", () => {
  it("offers no signals", async () => {
    render(
      <ProcessesCard
        hostId={1}
        metrics={
          {
            ...metrics([p("10", "1", "explorer.exe")]),
            system: { platform: "windows" },
          } as ServerMetrics
        }
      />,
    );
    fireEvent.keyDown(
      screen.getByRole("button", { name: "common.moreActions" }),
      { key: "Enter" },
    );
    expect(
      await screen.findByRole("menuitem", {
        name: "hostMetrics.process.copyPid",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", {
        name: "hostMetrics.process.signal.KILL",
      }),
    ).toBeNull();
  });
});
