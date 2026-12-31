import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncStatus } from "@/features/sync/sync/api";
import en from "@/locales/en.json";

const status = vi.hoisted(() => ({ value: null as SyncStatus | null }));
const confirm = vi.hoisted(() => vi.fn(async (_options: unknown) => true));
const api = vi.hoisted(() => ({
  getSyncConflicts: vi.fn(async () => []),
  getSyncErrors: vi.fn(async () => []),
  updateSyncSettings: vi.fn(),
  syncNow: vi.fn(),
  unlinkServer: vi.fn(),
  retrySyncErrors: vi.fn(),
  settleSyncConflict: vi.fn(),
  settleAllSyncConflicts: vi.fn(),
  probeServer: vi.fn(),
  getLinkPreview: vi.fn(),
  completeLink: vi.fn(),
  reloginLink: vi.fn(),
}));

vi.mock("@/features/sync/sync/api", () => api);
vi.mock("@/features/sync/sync/use-sync-status", () => ({
  useSyncStatus: () => status.value,
  useSyncAttentionCount: () => null,
}));
vi.mock("@/features/sync/sync/status", () => ({
  setSyncStatus: vi.fn(),
  refreshSyncStatus: vi.fn(),
  subscribeSyncStatus: vi.fn(() => () => {}),
}));
vi.mock("@/features/sync/sync/ElectronLoginForm", () => ({
  ElectronLoginForm: () => null,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/api/linked-server", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  notifySyncChanged: vi.fn(),
}));
vi.mock("@/api/hosts-request-cache", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  invalidateServerStatusCache: vi.fn(),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

const { SyncPanel } = await import("@/features/sync/sync/SyncPanel");

beforeEach(() => {
  (window as unknown as { electronAPI: unknown }).electronAPI = {
    invoke: vi.fn(async () => null),
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const LINKED: SyncStatus = {
  linked: true,
  serverUrl: "https://termix.example",
  serverName: "Home",
  account: { username: "luke" },
  status: "idle",
  lastSyncAt: new Date().toISOString(),
  pending: 0,
  conflicts: 0,
  errors: 0,
  entities: [
    {
      type: "hosts",
      owner: "core",
      ownerName: null,
      readOnly: false,
      onServer: true,
      onDevice: true,
      enabled: true,
    },
    {
      type: "snippets",
      owner: "snippets",
      ownerName: "Snippets",
      readOnly: false,
      onServer: true,
      onDevice: true,
      enabled: false,
    },
  ],
};

describe("SyncPanel", () => {
  it("explains this-device-only use and offers to link", () => {
    status.value = { linked: false, entities: [] };
    render(<SyncPanel />);
    expect(screen.getByText("sync.unlinkedTitle")).toBeTruthy();
    fireEvent.click(screen.getByText("sync.linkButton"));
    expect(screen.getByText("sync.wizard.title")).toBeTruthy();
  });

  it("shows the account, server and what syncs, grouped by feature", () => {
    status.value = LINKED;
    render(<SyncPanel />);
    expect(screen.getByText("Home")).toBeTruthy();
    expect(screen.getByText("luke")).toBeTruthy();
    expect(screen.getByText("sync.coreGroup")).toBeTruthy();
    expect(screen.getByText("Snippets")).toBeTruthy();
  });

  it("switches a kind of data off, keeping the others as they are", async () => {
    status.value = LINKED;
    api.updateSyncSettings.mockResolvedValue(LINKED);
    render(<SyncPanel />);
    const switches = screen.getAllByRole("switch");
    fireEvent.click(switches[0]);
    await waitFor(() =>
      expect(api.updateSyncSettings).toHaveBeenCalledWith({
        disabledTypes: expect.arrayContaining(["snippets", "hosts"]),
      }),
    );
  });

  it.each(["permission", "not_saved", "device_unread", "server_unread"])(
    "says why something did not sync: %s",
    async (reason) => {
      status.value = { ...LINKED, errors: 1 };
      api.getSyncErrors.mockResolvedValueOnce([
        { entityType: "snippets", syncId: "", reason },
      ] as never);
      render(<SyncPanel />);
      expect(
        await screen.findByText(`sync.errorReasons.${reason}`),
      ).toBeTruthy();
      expect(
        en.features.sync.sync.errorReasons[
          reason as keyof typeof en.features.sync.sync.errorReasons
        ],
      ).toBeTruthy();
    },
  );

  it("settles every conflict at once after a confirm", async () => {
    status.value = { ...LINKED, conflicts: 2 };
    api.getSyncConflicts.mockResolvedValueOnce([
      { id: 1, entityType: "hosts", syncId: "a", name: "A", createdAt: "" },
      { id: 2, entityType: "hosts", syncId: "b", name: "B", createdAt: "" },
    ] as never);
    render(<SyncPanel />);
    fireEvent.click(await screen.findByText("sync.keepAllServer"));
    await waitFor(() =>
      expect(api.settleAllSyncConflicts).toHaveBeenCalledWith("server"),
    );
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: "sync.keepAllServer" }),
    );
  });

  it("names a conflict by its kind when it has no name", async () => {
    status.value = { ...LINKED, conflicts: 1 };
    api.getSyncConflicts.mockResolvedValueOnce([
      {
        id: 1,
        entityType: "userPreferences",
        syncId: "userPreferences:singleton",
        name: null,
        createdAt: "",
      },
    ] as never);
    render(<SyncPanel />);
    const item = await screen.findByRole("listitem");
    expect(item.textContent).toMatch(/^sync\.entities\.userPreferences/);
  });

  it("asks to sign in again when the server ended the session", () => {
    status.value = { ...LINKED, status: "signed_out" };
    render(<SyncPanel />);
    expect(screen.getByText("sync.state.signedOut")).toBeTruthy();
    expect(screen.getByText("sync.signInAgain")).toBeTruthy();
    expect(screen.queryByText("sync.syncNow")).toBeNull();
  });

  it("changes one kind of data at a time, so no switch flips back", async () => {
    status.value = LINKED;
    let answer: (next: SyncStatus) => void = () => {};
    api.updateSyncSettings.mockReturnValue(
      new Promise<SyncStatus>((resolve) => {
        answer = resolve;
      }),
    );
    render(<SyncPanel />);
    const [hosts, snippets] = screen.getAllByRole("switch");
    fireEvent.click(hosts);
    await waitFor(() =>
      expect((snippets as HTMLButtonElement).disabled).toBe(true),
    );
    fireEvent.click(snippets);
    expect(api.updateSyncSettings).toHaveBeenCalledTimes(1);
    answer(LINKED);
    await waitFor(() =>
      expect((snippets as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("names what did not sync", async () => {
    status.value = { ...LINKED, errors: 1 };
    api.getSyncErrors.mockResolvedValueOnce([
      { entityType: "hosts", syncId: "a", name: "web 1", reason: "not_saved" },
    ] as never);
    render(<SyncPanel />);
    expect(await screen.findByText(/web 1$/)).toBeTruthy();
  });

  it("shows the first hundred errors and counts the rest", async () => {
    status.value = { ...LINKED, errors: 5000 };
    api.getSyncErrors.mockResolvedValueOnce(
      Array.from({ length: 5000 }, (_, index) => ({
        entityType: "hosts",
        syncId: String(index),
        name: `h${index}`,
        reason: "not_saved",
      })) as never,
    );
    render(<SyncPanel />);
    expect(await screen.findByText("sync.notShown")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(100);
  });

  it("says before unlinking what gets lost", async () => {
    status.value = { ...LINKED, conflicts: 1, pending: 2 };
    api.unlinkServer.mockResolvedValue({ linked: false, entities: [] });
    render(<SyncPanel />);
    fireEvent.click(screen.getByText("sync.unlink"));
    expect(await screen.findByText("sync.unlinkConflicts")).toBeTruthy();
    expect(screen.queryByText("sync.unlinkPending")).toBeNull();
    fireEvent.click(
      screen.getByRole("switch", { name: "sync.unlinkKeepTitle" }),
    );
    expect(screen.getByText("sync.unlinkPending")).toBeTruthy();
    fireEvent.click(screen.getAllByText("sync.unlink").at(-1) as HTMLElement);
    await waitFor(() => expect(api.unlinkServer).toHaveBeenCalledWith(false));
  });
});
