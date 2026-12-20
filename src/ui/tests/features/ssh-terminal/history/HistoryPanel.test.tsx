import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  t: (key: string) => key,
  get: vi.fn(async (_url: string) => ({ data: ["ls -la", "uptime"] })),
  del: vi.fn(async () => ({})),
  post: vi.fn(async () => ({})),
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
  useTranslation: () => ({ t: h.t }),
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
  h.api = { get: h.get, delete: h.del, post: h.post };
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
  vi.clearAllMocks();
});

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("HistoryPanel", () => {
  it("beside a terminal lists its host's commands and pastes on click", async () => {
    render(<HistoryPanel targetTab={tab} />);
    await settle();
    expect(h.get).toHaveBeenCalledWith("/command-history/1");
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.click(screen.getByText("uptime"));
    expect(paste).toHaveBeenCalledWith("uptime", { mirror: true });
  });

  it("refreshes when a command is saved while the panel is open", async () => {
    render(<HistoryPanel targetTab={tab} />);
    await settle();
    h.get.mockResolvedValueOnce({ data: ["whoami", "ls -la", "uptime"] });
    await act(async () => {
      await saveCommandToHistory(h.api as never, 1, "whoami");
    });
    expect(screen.getByText("whoami")).toBeTruthy();
  });

  it("filters by search", async () => {
    render(<HistoryPanel targetTab={tab} />);
    await settle();
    fireEvent.change(screen.getByPlaceholderText("history.searchPlaceholder"), {
      target: { value: "upt" },
    });
    expect(screen.queryByText("ls -la")).toBeNull();
    expect(screen.getByText("uptime")).toBeTruthy();
  });

  it("as a page with no terminal lets the user pick any SSH host", async () => {
    render(<HistoryPanel placement="tab" />);
    await settle();
    expect(screen.getByText("history.noHost")).toBeTruthy();
    expect(h.get).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("combobox", { name: "history.host" }));
    expect(screen.queryByRole("option", { name: "desk" })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: "db-1" }));
    await settle();
    expect(h.get).toHaveBeenCalledWith("/command-history/2");
    fireEvent.click(screen.getByText("ls -la"));
    await settle();
    expect(paste).not.toHaveBeenCalled();
    expect(h.copy).toHaveBeenCalledWith("ls -la");
    expect(h.toast.success).toHaveBeenCalledWith("common.copied");
  });

  it("as a page follows the terminal in front", async () => {
    render(<HistoryPanel targetTab={tab} placement="tab" />);
    await settle();
    expect(
      screen.getByRole("combobox", { name: "history.host" }).textContent,
    ).toBe("web-1");
    fireEvent.click(screen.getByText("uptime"));
    expect(paste).toHaveBeenCalled();
  });

  it("clears the whole history and opens settings", async () => {
    render(<HistoryPanel targetTab={tab} />);
    await settle();
    h.get.mockResolvedValueOnce({ data: [] });
    fireEvent.click(screen.getByLabelText("history.clearAll"));
    await settle();
    expect(h.del).toHaveBeenCalled();
    expect(screen.getByText("history.noHistoryEntries")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("history.settingsTitle"));
    expect(h.openTab).toHaveBeenCalledWith("settings", {
      data: { section: "plugin:ssh-terminal" },
    });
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
    expect(h.get).not.toHaveBeenCalled();
  });
});
