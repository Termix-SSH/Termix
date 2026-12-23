import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const entry = (id: number, command: string, hostId = 1) => ({
  id,
  hostId,
  command,
  executedAt: new Date().toISOString(),
});
const page = (next: number | null = null) => ({
  entries: [entry(9, "ls -la"), entry(8, "uptime", 2)],
  next,
  total: 2,
});

const h = vi.hoisted(() => ({
  t: (key: string) => key,
  pages: [] as unknown[],
  secrets: 0,
  paused: false,
  get: vi.fn(async (url: string, _options?: unknown): Promise<unknown> => {
    if (url === "/command-history") return { data: h.pages.shift() ?? page() };
    if (url === "/command-history/secrets")
      return { data: { count: h.secrets } };
    return { data: { user: { pauseHistory: h.paused } } };
  }),
  post: vi.fn(async (_url: string, _body?: unknown) => ({
    data: { deleted: 2, saved: true },
  })),
  copy: vi.fn(async () => true),
  api: {} as Record<string, unknown>,
  openTab: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  hosts: [
    { id: "1", name: "web-1", ip: "10.0.0.1", enableSsh: true },
    { id: "2", name: "db-1", ip: "10.0.0.2", enableSsh: true },
    { id: "3", name: "desk", ip: "10.0.0.3", enableSsh: false },
  ],
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: h.t, language: "en" }),
  useHosts: () => ({ hosts: h.hosts, loaded: true }),
  usePluginApi: () => h.api,
  useTabs: () => ({ openSingletonTab: h.openTab }),
  usePluginId: () => "ssh-terminal",
}));
vi.mock("@/components/surface/surface-scope", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useConfirm: () => async () => true,
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: h.copy }));
vi.mock("sonner", () => ({ toast: h.toast }));

import { saveCommandToHistory } from "@/features/ssh-terminal/terminal-api";
import { HistoryPanel } from "@/features/ssh-terminal/history/HistoryPanel";
import { registerSession } from "@/features/ssh-terminal/session-registry";
import type { TerminalHandle } from "@/features/ssh-terminal/terminal/terminal-types";

const tab = { id: "tab-1", label: "web-1", host: h.hosts[0] } as never;
let stop: (() => void) | null = null;
const paste = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  h.pages = [];
  h.secrets = 0;
  h.paused = false;
  h.api = { get: h.get, post: h.post };
  stop = registerSession({ id: "tab-1", hostId: 1, label: "web-1" }, {
    paste,
    focus: vi.fn(),
    sendInput: vi.fn(),
    subscribeOutput: () => () => {},
  } as unknown as TerminalHandle);
});

afterEach(() => {
  cleanup();
  stop?.();
  stop = null;
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

/** The filters the list was asked with, in order. */
const asked = () =>
  h.get.mock.calls
    .filter(([url]) => url === "/command-history")
    .map(([, options]) => (options as { params: unknown }).params);

describe("HistoryPanel", () => {
  it("beside a terminal lists its host's commands and pastes on click", async () => {
    render(<HistoryPanel targetTab={tab} />);
    await settle();
    expect(asked()).toEqual([{ hostId: 1 }]);
    expect(screen.queryByRole("combobox", { name: "history.host" })).toBeNull();
    fireEvent.click(screen.getByText("uptime"));
    expect(paste).toHaveBeenCalledWith("uptime", { mirror: true });
  });

  it("refreshes when a command is saved while the panel is open", async () => {
    render(<HistoryPanel targetTab={tab} />);
    await settle();
    h.pages = [{ entries: [entry(10, "whoami")], next: null, total: 1 }];
    await act(async () => {
      await saveCommandToHistory(h.api as never, 1, "whoami");
    });
    await settle();
    expect(screen.getByText("whoami")).toBeTruthy();
  });

  it("as a page searches every host on the server", async () => {
    render(<HistoryPanel placement="tab" />);
    await settle();
    expect(screen.getByText(/^web-1 \|/)).toBeTruthy();
    expect(screen.getByText(/^db-1 \|/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("history.searchPlaceholder"), {
      target: { value: "upt" },
    });
    await settle();
    fireEvent.click(screen.getByRole("combobox", { name: "history.host" }));
    expect(screen.queryByRole("option", { name: "desk" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "db-1" }));
    await settle();
    fireEvent.click(screen.getByRole("combobox", { name: "history.time" }));
    fireEvent.click(screen.getByRole("option", { name: "history.times.week" }));
    await settle();
    expect(asked()).toEqual([
      {},
      { text: "upt" },
      { text: "upt", hostId: 2 },
      { text: "upt", hostId: 2, since: expect.any(String) },
    ]);
  });

  it("copies when there is no terminal, and inserts when there is one", async () => {
    const { rerender } = render(<HistoryPanel placement="tab" />);
    await settle();
    fireEvent.click(screen.getByText("ls -la"));
    await settle();
    expect(h.copy).toHaveBeenCalledWith("ls -la", { secret: "check" });
    rerender(<HistoryPanel targetTab={tab} placement="tab" />);
    await settle();
    fireEvent.click(screen.getByText("uptime"));
    expect(paste).toHaveBeenCalledWith("uptime", { mirror: true });
    expect(h.toast.success).toHaveBeenLastCalledWith("history.insertedInto");
  });

  it("loads older pages without repeating a command", async () => {
    h.pages = [
      page(8),
      { entries: [entry(3, "ls -la"), entry(2, "df -h")], next: null },
    ];
    render(<HistoryPanel placement="tab" />);
    await settle();
    fireEvent.click(screen.getByText("history.more"));
    await settle();
    expect(asked()[1]).toEqual({ before: 8 });
    expect(screen.getAllByText("ls -la")).toHaveLength(1);
    expect(screen.getByText("df -h")).toBeTruthy();
    expect(screen.queryByText("history.more")).toBeNull();
  });

  it("deletes what the search finds and opens settings", async () => {
    render(<HistoryPanel targetTab={tab} />);
    await settle();
    fireEvent.click(screen.getByLabelText("history.deleteMatching"));
    await settle();
    expect(h.post).toHaveBeenCalledWith("/command-history/delete-matching", {
      hostId: 1,
    });
    fireEvent.click(screen.getByLabelText("history.settingsTitle"));
    expect(h.openTab).toHaveBeenCalledWith("settings", {
      data: { section: "plugin:ssh-terminal" },
    });
  });

  it("offers once to clean old secrets", async () => {
    h.secrets = 2;
    render(<HistoryPanel placement="tab" />);
    await settle();
    fireEvent.click(screen.getByText("history.secretsDelete"));
    await settle();
    expect(h.post).toHaveBeenCalledWith("/command-history/secrets", {
      action: "delete",
    });
    expect(screen.queryByText("history.secretsFound")).toBeNull();
  });

  it("says when history is paused", async () => {
    h.paused = true;
    render(<HistoryPanel placement="tab" />);
    await settle();
    expect(screen.getByText("history.paused")).toBeTruthy();
  });

  it("says when tracking is off for the host", async () => {
    const off = {
      ...h.hosts[0],
      pluginSettings: { "ssh-terminal": { enableCommandHistory: false } },
    };
    render(
      <HistoryPanel targetTab={{ ...(tab as object), host: off } as never} />,
    );
    await settle();
    expect(screen.getByText("history.trackingDisabled")).toBeTruthy();
    expect(asked()).toEqual([]);
  });
});
