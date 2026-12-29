import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type React from "react";

const api = vi.hoisted(() => ({
  hosts: vi.fn(),
  status: vi.fn(),
  ensure: vi.fn(),
  browse: vi.fn(),
  preview: vi.fn(),
  recent: vi.fn(),
  shortcuts: vi.fn(),
  addShortcut: vi.fn(),
  removeShortcut: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("@/features/file-manager/api/hosts", () => ({
  getSSHHosts: api.hosts,
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  getSSHStatus: api.status,
  ensureSSHSessionForHost: api.ensure,
  browseSSHDirectory: api.browse,
}));
vi.mock("@/features/file-manager/api/transfer-api", () => ({
  getTransferMethodPreview: api.preview,
  getTransferRecent: api.recent,
}));
vi.mock("@/features/file-manager/api/file-manager-data-api", () => ({
  getFolderShortcuts: api.shortcuts,
  addFolderShortcut: api.addShortcut,
  removeFolderShortcut: api.removeShortcut,
}));

import {
  connectionLabel,
  formatTruncatedDestination,
  useTransferDestination,
  type TransferToHostDialogProps,
} from "@/features/file-manager/components/useTransferDestination";

const source = { id: 1, name: "src", ip: "10.0.0.1" };
const web = { id: 2, name: "web", ip: "10.0.0.2" };
const db = { id: 3, name: "", ip: "10.0.0.3" };
const off = { id: 4, name: "off", ip: "10.0.0.4", enableSsh: false };

function dirs(path: string, names: string[]) {
  return {
    status: "ok",
    path,
    files: [
      { name: ".", type: "directory" },
      { name: "file.txt", type: "file" },
      ...names.map((name) => ({ name, type: "directory" })),
    ],
  };
}

function setUp(overrides: Partial<TransferToHostDialogProps> = {}) {
  const onConfirm = vi.fn();
  const onOpenChange = vi.fn();
  const props: TransferToHostDialogProps = {
    open: true,
    onOpenChange,
    files: [{ name: "a.txt", type: "file", path: "/home/a.txt" }],
    move: false,
    sourceHost: source as never,
    sourceSessionId: "1",
    onConfirm,
    ...overrides,
  };
  const hook = renderHook(
    (p: TransferToHostDialogProps) => useTransferDestination(p),
    {
      initialProps: props,
    },
  );
  return { ...hook, props, onConfirm, onOpenChange };
}

beforeEach(() => {
  api.hosts.mockResolvedValue([source, web, db, off]);
  api.status.mockImplementation(async (id: string) => {
    if (id === "3") throw new Error("down");
    return { connected: id === "2" };
  });
  api.ensure.mockResolvedValue({ state: "ready" });
  api.browse.mockImplementation(async (_id: string, path: string) =>
    path === "/missing"
      ? { status: "not_found", path, files: [] }
      : path === "/bad"
        ? { status: "error", path, files: [] }
        : dirs(path, ["var", "vault", "srv"]),
  );
  api.preview.mockResolvedValue({ resolvedMethod: "tar" });
  api.recent.mockResolvedValue([{ id: 1, destHostId: 2, destPath: "/srv" }]);
  api.shortcuts.mockResolvedValue([{ id: 1, name: "srv", path: "/srv" }]);
  api.addShortcut.mockResolvedValue({});
  api.removeShortcut.mockResolvedValue({});
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("transfer destination labels", () => {
  it("shortens long destinations", () => {
    expect(formatTruncatedDestination("web", "/")).toBe("web: /");
    expect(formatTruncatedDestination("web", "C:\\data\\")).toBe(
      "web: /C:/data",
    );
    expect(formatTruncatedDestination("web", "/a/b/c/d")).toBe("web: .../c/d");
  });

  it("names each connection state", () => {
    const t = (key: string) => key;
    expect(
      ["ready", "connecting", "auth_required", "error", "other"].map((s) =>
        connectionLabel(s as never, t),
      ),
    ).toEqual([
      "transfer.hostReady",
      "transfer.hostConnecting",
      "transfer.hostAuthRequired",
      "transfer.hostConnectionFailed",
      "transfer.hostDisconnected",
    ]);
  });
});

describe("useTransferDestination", () => {
  it("lists other hosts that browse files with their state", async () => {
    const { result } = setUp();
    await waitFor(() => expect(result.current.loadingHosts).toBe(false));
    expect(result.current.availableHosts.map((h) => h.id)).toEqual([2, 3]);
    expect(result.current.recents).toHaveLength(1);
    expect(result.current.sourceLabel).toBe("src:/home/a.txt");
    expect(result.current.isArchiveTransfer).toBe(false);
    expect(result.current.hostName(3)).toBe("10.0.0.3");
    expect(result.current.hostName(9)).toBe("9");
  });

  it("browses a ready host, walks folders and confirms a single file", async () => {
    const { result, onConfirm, onOpenChange } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    act(() => result.current.handleHostChange("2"));
    await waitFor(() => expect(result.current.browseStatus).toBe("ok"));
    expect(result.current.isHostReady).toBe(true);
    expect(result.current.browseEntries.map((e) => e.name)).toEqual([
      "srv",
      "var",
      "vault",
    ]);
    expect(result.current.shortcuts).toHaveLength(1);

    await act(async () => result.current.handleBrowseInto("/var"));
    expect(result.current.browsePath).toBe("/var");
    expect(result.current.destPath).toBe("/var");
    expect(result.current.browseEntries[0].path).toBe("/var/srv");
    await act(async () => result.current.handleBrowseUp());
    expect(result.current.browsePath).toBe("/");
    await act(async () => result.current.handleBrowseUp());

    await act(async () => result.current.handleBrowseInto("/missing"));
    expect(result.current.browseStatus).toBe("not_found");
    await act(async () => result.current.handleBrowseInto("/bad"));
    expect(result.current.browseStatus).toBe("error");
    api.browse.mockRejectedValueOnce(new Error("lost"));
    await act(async () => result.current.handleBrowseInto("/x"));
    expect(result.current.browseStatus).toBe("error");

    expect(result.current.formatBrowsePathLabel("/a/b/c/d")).toBe(".../c/d");
    expect(result.current.formatBrowsePathLabel("/a/b")).toBe("/a/b");
    expect(result.current.formatBrowsePathLabel("/")).toBe("/");

    act(() => result.current.setDestPath("/srv/"));
    act(() => result.current.setParallelSegmentCount("12"));
    act(() => result.current.handleConfirm());
    expect(onConfirm).toHaveBeenCalledWith(
      "2",
      2,
      "/srv/a.txt",
      "/srv/",
      "auto",
      8,
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("connects a host that was not ready and shows its error", async () => {
    api.ensure.mockResolvedValue({ state: "error", error: "auth failed" });
    const { result, onConfirm } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    act(() => result.current.handleHostChange("3"));
    await waitFor(() =>
      expect(result.current.connectionErrors[3]).toBe("auth failed"),
    );
    expect(result.current.selectedConnectionState).toBe("error");
    act(() => result.current.handleConfirm());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("picks a recent destination and browses it", async () => {
    const { result } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    await act(async () => result.current.handleSelectDestination(2, "/srv"));
    await waitFor(() => expect(result.current.browsePath).toBe("/srv"));
    act(() => result.current.handleSelectDestination(3, "/data"));
    expect(result.current.selectedHostId).toBe("3");
  });

  it("browses a typed path after a pause", async () => {
    const { result } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    act(() => result.current.handleHostChange("2"));
    await waitFor(() => expect(result.current.browseStatus).toBe("ok"));
    act(() => result.current.setDestPath("/opt"));
    await waitFor(() => expect(result.current.browsePath).toBe("/opt"), {
      timeout: 2000,
    });
    expect(result.current.destPath).toBe("/opt");
  });

  it("adds and removes folder shortcuts", async () => {
    const { result } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    await act(async () => result.current.handleAddShortcut());
    expect(api.addShortcut).not.toHaveBeenCalled();
    act(() => result.current.handleHostChange("2"));
    await waitFor(() => expect(result.current.shortcuts).toHaveLength(1));
    act(() => result.current.setDestPath("/srv"));
    await act(async () => result.current.handleAddShortcut());
    expect(api.addShortcut).not.toHaveBeenCalled();
    act(() => result.current.setDestPath("/var/www"));
    await act(async () => result.current.handleAddShortcut());
    expect(api.addShortcut).toHaveBeenCalledWith(2, "/var/www", "www");
    await act(async () => result.current.handleRemoveShortcut("/srv"));
    expect(api.removeShortcut).toHaveBeenCalledWith(2, "/srv");
    expect(toast.success).toHaveBeenCalledTimes(2);
    api.addShortcut.mockRejectedValueOnce(new Error("x"));
    act(() => result.current.setDestPath("/tmp"));
    await act(async () => result.current.handleAddShortcut());
    api.removeShortcut.mockRejectedValueOnce(new Error("x"));
    await act(async () => result.current.handleRemoveShortcut("/tmp"));
    expect(toast.success).toHaveBeenCalledTimes(2);
  });

  it("keeps the folder asked for last when answers come out of order", async () => {
    const { result } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    act(() => result.current.handleHostChange("2"));
    await waitFor(() => expect(result.current.browseStatus).toBe("ok"));
    let answer!: (listing: unknown) => void;
    api.browse.mockReturnValueOnce(new Promise((done) => (answer = done)));
    act(() => result.current.handleBrowseInto("/var"));
    await act(async () => result.current.handleBrowseInto("/srv"));
    await act(async () => answer(dirs("/var", ["old"])));
    expect(result.current.browsePath).toBe("/srv");
    expect(result.current.destPath).toBe("/srv");
    expect(result.current.browseLoading).toBe(false);
  });

  it("does not show one host's folders after another was picked", async () => {
    const { result } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    let answer!: (listing: unknown) => void;
    api.browse.mockReturnValueOnce(new Promise((done) => (answer = done)));
    act(() => result.current.handleHostChange("2"));
    await waitFor(() => expect(api.browse).toHaveBeenCalled());
    api.ensure.mockResolvedValue({ state: "error", error: "no" });
    await act(async () => result.current.handleHostChange("3"));
    await act(async () => answer(dirs("/var", ["old"])));
    expect(result.current.browseEntries).toEqual([]);
    expect(result.current.destPath).toBe("");
    expect(result.current.browseLoading).toBe(false);
  });

  it("leaves what was typed since Tab alone", async () => {
    const { result } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    act(() => result.current.handleHostChange("2"));
    await waitFor(() => expect(result.current.browseStatus).toBe("ok"));
    const input = document.createElement("input");
    (
      result.current
        .destPathInputRef as React.MutableRefObject<HTMLInputElement>
    ).current = input;
    let answer!: (listing: unknown) => void;
    api.browse.mockReturnValueOnce(new Promise((done) => (answer = done)));
    input.value = "/sr";
    input.setSelectionRange(3, 3);
    result.current.handleDestPathKeyDown({
      key: "Tab",
      shiftKey: false,
      preventDefault: vi.fn(),
    } as unknown as React.KeyboardEvent<HTMLInputElement>);
    input.value = "/srv/www";
    const before = result.current.destPath;
    await act(async () => answer(dirs("/", ["srv"])));
    expect(result.current.destPath).toBe(before);
  });

  it("completes a folder name on Tab", async () => {
    const { result } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    act(() => result.current.handleHostChange("2"));
    await waitFor(() => expect(result.current.browseStatus).toBe("ok"));
    const input = document.createElement("input");
    (
      result.current
        .destPathInputRef as React.MutableRefObject<HTMLInputElement>
    ).current = input;
    const tab = (value: string) => {
      input.value = value;
      input.setSelectionRange(value.length, value.length);
      const event = {
        key: "Tab",
        shiftKey: false,
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent<HTMLInputElement>;
      result.current.handleDestPathKeyDown(event);
      return event;
    };
    tab("/sr");
    await waitFor(() => expect(result.current.destPath).toBe("/srv/"));
    // var and vault share no more than what was typed, so nothing changes.
    const calls = api.browse.mock.calls.length;
    tab("/va");
    await waitFor(() =>
      expect(api.browse.mock.calls.length).toBeGreaterThan(calls),
    );
    expect(result.current.destPath).toBe("/srv/");
    tab("/zz");
    tab("/");
    tab("sr");
    const shift = {
      key: "Tab",
      shiftKey: true,
      preventDefault: vi.fn(),
    } as unknown as React.KeyboardEvent<HTMLInputElement>;
    result.current.handleDestPathKeyDown(shift);
    expect(shift.preventDefault).not.toHaveBeenCalled();
  });

  it("previews the method for a folder transfer", async () => {
    const { result, onConfirm } = setUp({
      files: [
        { name: "a", type: "directory", path: "/a" },
        { name: "b.txt", type: "file", path: "/b.txt" },
      ],
      move: true,
    });
    expect(result.current.sourceLabel).toContain("transfer.itemsSummary");
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    act(() => result.current.handleHostChange("2"));
    await waitFor(() =>
      expect(result.current.methodPreview).toEqual({ resolvedMethod: "tar" }),
    );
    api.preview.mockRejectedValueOnce({ message: "no tar" });
    act(() => result.current.setMethodPreference("tar"));
    await waitFor(() =>
      expect(result.current.methodPreviewError).toBe("no tar"),
    );
    act(() => result.current.setParallelSegmentCount("auto"));
    act(() => result.current.handleConfirm());
    expect(onConfirm).toHaveBeenCalledWith("2", 2, "/", "/", "tar", undefined);
  });

  it("survives hosts and recents failing to load", async () => {
    api.hosts.mockRejectedValue(new Error("x"));
    api.recent.mockRejectedValue(new Error("x"));
    const { result } = setUp({ sourceHost: { id: 0, ip: "x" } as never });
    await waitFor(() => expect(result.current.loadingHosts).toBe(false));
    expect(result.current.availableHosts).toEqual([]);
    expect(result.current.recents).toEqual([]);
  });

  it("resets when it opens again and clears shortcuts on failure", async () => {
    api.shortcuts.mockRejectedValue(new Error("x"));
    const { result, rerender, props } = setUp();
    await waitFor(() => expect(result.current.availableHosts).toHaveLength(2));
    act(() => result.current.handleHostChange("2"));
    await waitFor(() => expect(api.shortcuts).toHaveBeenCalled());
    expect(result.current.shortcuts).toEqual([]);
    rerender({ ...props, open: false });
    rerender({ ...props, open: true });
    await waitFor(() => expect(result.current.selectedHostId).toBe(""));
  });
});
