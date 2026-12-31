import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

const listSSHFiles = vi.fn();
const deleteSSHItem = vi.fn();
vi.mock(
  "@/features/file-manager/api/ssh-file-operations-api",
  async (load) => ({
    ...(await load<object>()),
    listSSHFiles: (...args: unknown[]) => listSSHFiles(...args),
    deleteSSHItem: (...args: unknown[]) => deleteSSHItem(...args),
  }),
);

import { useFilesConflicts } from "@/features/file-manager/useFilesConflicts";
import { useFilesClipboard } from "@/features/file-manager/useFilesClipboard";
import type { useFilesState } from "@/features/file-manager/useFilesState";

type State = ReturnType<typeof useFilesState>;
const t = ((key: string) => key) as unknown as State["t"];
const file = (name: string) => ({
  name,
  path: "/a/" + name,
  type: "file" as const,
});

function conflicts(overrides: Partial<State>) {
  return renderHook(() =>
    useFilesConflicts({
      sshSessionId: "s",
      currentPath: "/a/sub",
      t,
      files: [file("after.txt")],
      isLoading: false,
      lastSuccessfulPathRef: { current: "/a/sub" },
      setUndoHistory: vi.fn(),
      ...overrides,
    } as unknown as State),
  ).result.current;
}

describe("Files clash planning", () => {
  beforeEach(() => listSSHFiles.mockReset());

  it("reads the folder again while the list on screen is the last folder's", async () => {
    listSSHFiles.mockResolvedValue({ files: [] });
    const { planConflicts } = conflicts({
      lastSuccessfulPathRef: { current: "/a" },
    });
    const plan = await planConflicts([file("after.txt")], "/a/sub");
    expect(listSSHFiles).toHaveBeenCalledWith("s", "/a/sub", { force: true });
    expect(plan).toEqual([
      expect.objectContaining({ overwrite: false, existing: undefined }),
    ]);
  });

  it("reads the folder again while it is loading", async () => {
    listSSHFiles.mockResolvedValue({ files: [] });
    const { planConflicts } = conflicts({ isLoading: true });
    await planConflicts([file("after.txt")], "/a/sub");
    expect(listSSHFiles).toHaveBeenCalledTimes(1);
  });

  it("uses the list on screen once it belongs to the folder", async () => {
    const { planConflicts, nameConflict } = conflicts({});
    void planConflicts([file("other.txt")], "/a/sub/");
    await Promise.resolve();
    expect(listSSHFiles).not.toHaveBeenCalled();
    expect(nameConflict).toBeNull();
  });
});

describe("Files right click", () => {
  it("shows the empty space menu and clears the selection", () => {
    const setContextMenu = vi.fn();
    const clearSelection = vi.fn();
    const state = {
      selectedFiles: [file("a.txt")],
      setContextMenu,
      clearSelection,
      t,
    } as unknown as State;
    const { result } = renderHook(() =>
      useFilesClipboard(
        state,
        {} as never,
        { ensureSSHConnection: vi.fn() } as never,
        { planConflicts: vi.fn() } as never,
      ),
    );
    const event = {
      preventDefault: vi.fn(),
      clientX: 5,
      clientY: 6,
    } as unknown as React.MouseEvent;
    act(() => result.current.handleContextMenu(event));
    expect(clearSelection).toHaveBeenCalled();
    expect(setContextMenu).toHaveBeenCalledWith(
      expect.objectContaining({ files: [], isVisible: true }),
    );
  });

  it("keeps the selection when a selected file is right clicked", () => {
    const setContextMenu = vi.fn();
    const clearSelection = vi.fn();
    const selected = [file("a.txt"), file("b.txt")];
    const state = {
      selectedFiles: selected,
      setContextMenu,
      clearSelection,
      t,
    } as unknown as State;
    const { result } = renderHook(() =>
      useFilesClipboard(
        state,
        {} as never,
        { ensureSSHConnection: vi.fn() } as never,
        { planConflicts: vi.fn() } as never,
      ),
    );
    const event = {
      preventDefault: vi.fn(),
      clientX: 5,
      clientY: 6,
    } as unknown as React.MouseEvent;
    act(() => result.current.handleContextMenu(event, selected[1]));
    expect(clearSelection).not.toHaveBeenCalled();
    expect(setContextMenu).toHaveBeenCalledWith(
      expect.objectContaining({ files: selected }),
    );
  });
});

describe("Files undo of a pasted copy", () => {
  const noTrash = { response: { data: { trashUnavailable: true } } };
  const copy = {
    originalPath: "/a/docs",
    targetPath: "/tmp/docs",
    targetName: "docs",
    isDirectory: true,
  };

  function undo(agree: boolean) {
    const setUndoHistory = vi.fn();
    const confirm = vi.fn().mockResolvedValue(agree);
    const state = {
      t,
      sshSessionId: "s",
      files: [],
      confirm,
      blockedByLock: () => false,
      pendingDeleteRef: { current: Promise.resolve() },
      setUndoHistory,
      undoHistory: [
        {
          type: "copy",
          description: "",
          data: { operation: "copy", copiedFiles: [copy] },
          timestamp: 0,
        },
      ],
    } as unknown as State;
    const { result } = renderHook(() =>
      useFilesClipboard(
        state,
        { handleRefreshDirectory: vi.fn() } as never,
        { ensureSSHConnection: vi.fn() } as never,
        { planConflicts: vi.fn() } as never,
      ),
    );
    return { result, confirm, setUndoHistory };
  }

  beforeEach(() => deleteSSHItem.mockReset());

  it("offers to delete permanently when Trash cannot take the copy", async () => {
    deleteSSHItem.mockRejectedValueOnce(noTrash).mockResolvedValueOnce({});
    const { result, confirm, setUndoHistory } = undo(true);
    await act(() => result.current.handleUndo());
    expect(confirm).toHaveBeenCalledWith({
      title: "fileManager.trashUnavailableConfirm",
    });
    expect(deleteSSHItem.mock.calls.map((c) => [c[1], c[2], c[5]])).toEqual([
      ["/tmp/docs", true, false],
      ["/tmp/docs", true, true],
    ]);
    expect(setUndoHistory).toHaveBeenCalled();
  });

  it("keeps the copy and the undo step when the answer is no", async () => {
    deleteSSHItem.mockRejectedValueOnce(noTrash);
    const { result, setUndoHistory } = undo(false);
    await act(() => result.current.handleUndo());
    expect(deleteSSHItem).toHaveBeenCalledTimes(1);
    expect(setUndoHistory).not.toHaveBeenCalled();
  });
});
