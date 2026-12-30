import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prefs = vi.hoisted(() => ({
  loaded: true,
  preferences: { onboarding: { seen: {} } as Record<string, unknown> },
  markOnboardingSeen: vi.fn(),
}));
const shell = vi.hoisted(() => ({
  hosts: { loaded: true, list: [] as unknown[], reload: vi.fn(async () => {}) },
  tabs: { openSingleton: vi.fn(), connectHost: vi.fn() },
}));
const electron = vi.hoisted(() => ({ isElectron: vi.fn(() => false) }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/contexts/ui-preferences", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUiPreferencesContext: () => prefs,
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../shell/mock-shell")).mockShellContext(() => shell),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ has: () => true }),
}));
vi.mock("@/lib/electron", () => electron);
vi.mock("@/features/telemetry/FirstRunLine", () => ({
  FirstRunLine: () => <p>usage stats line</p>,
}));
vi.mock("@/sidebar/HostManagerData", () => ({
  sshHostToHost: (host: { id: number }) => ({ id: String(host.id) }),
}));
vi.mock("@/hosts/editor/AddHostPage", () => ({
  FirstHostForm: ({
    header,
    footerStart,
    onSaved,
  }: {
    header: React.ReactNode;
    footerStart: React.ReactNode;
    onSaved: (host: { id: number }, connect: boolean) => void;
  }) => (
    <div>
      {header}
      {footerStart}
      <button onClick={() => onSaved({ id: 1 }, false)}>save</button>
      <button onClick={() => onSaved({ id: 1 }, true)}>save and connect</button>
    </div>
  ),
}));
vi.mock("@/first-run/LinkServer", () => ({
  default: ({ onLinked }: { onLinked: () => void }) => (
    <div>
      link dialog
      <button onClick={onLinked}>linked now</button>
    </div>
  ),
}));

vi.mock("@/first-run/RestoreBackup", () => ({
  RestoreBackup: () => <div>restore form</div>,
}));

import { FirstRun } from "@/first-run/FirstRun";
import { registerAction } from "@/registry/action-registry";
import { isFirstRunMarked, markFirstRun } from "@/lib/stored-login";

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  prefs.preferences.onboarding = { seen: {} };
  shell.hosts.list = [];
  electron.isElectron.mockReturnValue(false);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("FirstRun", () => {
  it("shows nothing to an updated install", () => {
    markFirstRun();
    prefs.preferences.onboarding = { seen: { "classic-layout.layout": 1 } };
    render(<FirstRun />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows nothing on the web without a new account", () => {
    render(<FirstRun />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("saves a host, then finishes on the done screen", async () => {
    markFirstRun();
    render(<FirstRun />);
    expect(screen.getByRole("dialog", { name: "firstRun.label" })).toBeTruthy();
    expect(await screen.findByText("usage stats line")).toBeTruthy();
    expect(screen.queryByText("firstRun.linkServer")).toBeNull();
    fireEvent.click(screen.getByText("save"));
    fireEvent.click(screen.getByText("firstRun.open"));
    expect(prefs.markOnboardingSeen).toHaveBeenCalledWith(
      { "first-run": 1 },
      { completed: true, skipped: false },
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(isFirstRunMarked()).toBe(false);
  });

  it("keeps the done screen open after the desktop host list refreshes", () => {
    electron.isElectron.mockReturnValue(true);
    const view = render(<FirstRun />);
    fireEvent.click(screen.getByText("save"));
    shell.hosts.list = [{ id: 1 }];
    view.rerender(<FirstRun />);
    fireEvent.click(screen.getByText("firstRun.open"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(prefs.markOnboardingSeen).toHaveBeenCalledOnce();
  });

  it("connects right away from the host screen", () => {
    markFirstRun();
    render(<FirstRun />);
    fireEvent.click(screen.getByText("save and connect"));
    expect(shell.tabs.connectHost).toHaveBeenCalledWith({ id: "1" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("can be skipped or sent to the import", () => {
    const opened = vi.fn();
    const stop = registerAction("import-export.importApp", opened);
    markFirstRun();
    render(<FirstRun />);
    fireEvent.click(screen.getByText("firstRun.skip"));
    expect(prefs.markOnboardingSeen).toHaveBeenCalledWith(
      { "first-run": 1 },
      { completed: true, skipped: true },
    );
    cleanup();
    markFirstRun();
    render(<FirstRun />);
    fireEvent.click(screen.getByText("firstRun.import"));
    expect(shell.tabs.openSingleton).toHaveBeenCalledWith("hosts");
    expect(opened).toHaveBeenCalledOnce();
    stop();
  });

  it("lets an empty desktop app pick a host or linking a server", async () => {
    electron.isElectron.mockReturnValue(true);
    render(<FirstRun />);
    expect(
      screen.getByRole("tablist", { name: "firstRun.startLabel" }),
    ).toBeTruthy();
    expect(screen.queryByText("link dialog")).toBeNull();
    fireEvent.click(screen.getByText("firstRun.linkServer"));
    expect(await screen.findByText("link dialog")).toBeTruthy();
    fireEvent.click(screen.getByText("firstRun.addHost"));
    expect(screen.queryByText("link dialog")).toBeNull();

    fireEvent.click(screen.getByText("firstRun.linkServer"));
    fireEvent.click(await screen.findByText("linked now"));
    expect(screen.getByText("firstRun.linkedHint")).toBeTruthy();
    expect(screen.queryByText("firstRun.doneHint")).toBeNull();
  });

  it("stays away from a full screen view", () => {
    markFirstRun();
    window.history.replaceState({}, "", "/?view=x.y");
    render(<FirstRun />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers a restore on the desktop", async () => {
    electron.isElectron.mockReturnValue(true);
    render(<FirstRun />);
    fireEvent.click(screen.getByText("firstRun.restore"));
    expect(await screen.findByText("restore form")).toBeTruthy();
    fireEvent.click(screen.getByText("firstRun.addHost"));
    expect(screen.getByText("firstRun.hostTitle")).toBeTruthy();
  });
});
