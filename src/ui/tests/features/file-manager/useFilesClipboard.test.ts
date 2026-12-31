import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesClipboard } from "@/features/file-manager/useFilesClipboard";
import type { FileItem } from "@/features/file-manager/host-types";

const api = vi.hoisted(() => ({
  copySSHItem: vi.fn(),
  moveSSHItem: vi.fn(),
  transferItemsOnHost: vi.fn(),
  deleteSSHItem: vi.fn(),
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => api);
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const one: FileItem = { name: "one", path: "/src/one", type: "file" };
const two: FileItem = { name: "two", path: "/src/two", type: "directory" };

const state = {
  clipboard: null as unknown,
  setClipboard: vi.fn(),
  currentHost: { id: 1 },
  sshSessionId: "s1",
  isFtp: false,
  t: (key: string) => key,
  blockedByLock: () => false,
  currentPath: "/dest",
  clearSelection: vi.fn(),
  setUndoHistory: vi.fn(),
  pendingDeleteRef: { current: Promise.resolve() },
};
const refresh = vi.fn();
const overwrite = vi.fn(() => false);

const paste = async (operation: "copy" | "cut") => {
  state.clipboard = { files: [one, two], operation, sourceHostId: 1 };
  const { result } = renderHook(() =>
    useFilesClipboard(
      state as never,
      { handleRefreshDirectory: refresh } as never,
      { ensureSSHConnection: vi.fn() } as never,
      {
        planConflicts: async (items: FileItem[]) =>
          items.map((item) => ({
            item,
            name: item.name,
            overwrite: overwrite(),
          })),
      } as never,
    ),
  );
  await act(async () => {
    await result.current.handlePasteFiles();
  });
};

/** What the undo list gets, newest last. */
const undo = () => {
  const update = state.setUndoHistory.mock.calls.at(-1)?.[0];
  return typeof update === "function" ? update([]) : update;
};

beforeEach(() => {
  vi.clearAllMocks();
  state.isFtp = false;
});

describe("pasting on the same host", () => {
  it("keeps the files that did not move on the clipboard", async () => {
    api.transferItemsOnHost.mockResolvedValue([true, false]);
    await paste("cut");
    expect(state.setClipboard).toHaveBeenCalledWith(
      expect.objectContaining({ files: [two] }),
    );
    expect(undo()).toEqual([
      expect.objectContaining({
        type: "cut",
        data: expect.objectContaining({
          copiedFiles: [
            expect.objectContaining({
              originalPath: "/src/one",
              targetPath: "/dest/one",
            }),
          ],
        }),
      }),
    ]);
    expect(refresh).toHaveBeenCalled();
  });

  it("cannot undo once a file was written over", async () => {
    overwrite.mockReturnValueOnce(true).mockReturnValueOnce(true);
    api.transferItemsOnHost.mockResolvedValue([true, true]);
    await paste("copy");
    expect(state.setUndoHistory).toHaveBeenCalledExactlyOnceWith([]);
  });

  it("goes on past a file that fails over FTP and says why", async () => {
    state.isFtp = true;
    api.copySSHItem
      .mockRejectedValueOnce({ response: { status: 403 } })
      .mockResolvedValueOnce({ targetPath: "/dest/two (1)", uniqueName: "x" });
    await paste("copy");
    expect(toast.error).toHaveBeenCalledWith("fileManager.permissionDenied");
    expect(undo()[0].data.copiedFiles).toEqual([
      expect.objectContaining({
        targetPath: "/dest/two (1)",
        targetName: "x",
        isDirectory: true,
      }),
    ]);
  });

  it("moves over FTP and reports an error it has no words for", async () => {
    state.isFtp = true;
    api.moveSSHItem
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("boom"));
    await paste("cut");
    expect(api.moveSSHItem).toHaveBeenCalledTimes(2);
    expect(toast.error).toHaveBeenCalledWith("fileManager.operationFailed");
    expect(state.setClipboard).toHaveBeenCalledWith(
      expect.objectContaining({ files: [two] }),
    );
  });
});
