import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesDelete } from "@/features/file-manager/useFilesDelete";
import type { FileItem } from "@/features/file-manager/host-types";

const api = vi.hoisted(() => ({
  trashSSHItems: vi.fn(),
  cancelDeleteItems: vi.fn(),
  setSudoPassword: vi.fn(),
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => api);
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const file: FileItem = { name: "a", path: "/srv/a", type: "file" };

const state = {
  currentPath: "/srv",
  sshSessionId: "s1",
  isFtp: false,
  updateDeletingPaths: vi.fn(),
  deletingPathsRef: { current: new Set<string>() },
  pendingDeleteRef: { current: Promise.resolve() as Promise<unknown> },
  clearSelection: vi.fn(),
  t: (key: string) => key,
  commitFilesForPath: vi.fn(),
  filesForPath: () => [file],
  setPendingSudoOperation: vi.fn(),
  setSudoDialogOpen: vi.fn(),
  currentHost: { id: 1, name: "box", ip: "10.0.0.1", port: 22 },
  confirm: vi.fn(async () => true),
  blockedByLock: () => false,
  confirmBeforeTrash: false,
  pendingSudoOperation: null,
  setCurrentPath: vi.fn(),
};
const refresh = vi.fn();

const remove = async (options?: { permanent?: boolean }) => {
  const { result } = renderHook(() =>
    useFilesDelete(
      state as never,
      { ensureSSHConnection: vi.fn() } as never,
      { handleRefreshDirectory: refresh, loadDirectory: vi.fn() } as never,
      { handleDownloadFile: vi.fn() } as never,
    ),
  );
  await act(async () => {
    await result.current.handleDeleteFiles([file], options);
  });
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("what a failed delete says", () => {
  it.each([
    [{ response: { status: 403 } }, "fileManager.permissionDenied"],
    [
      { response: { data: { error: "Permission denied" } } },
      "fileManager.permissionDenied",
    ],
    [new Error("connection lost"), "fileManager.sshConnectionFailed"],
    [new Error("disk on fire"), "fileManager.failedToDeleteItems"],
  ])("%o", async (thrown, message) => {
    api.trashSSHItems.mockRejectedValue(thrown);
    await remove();
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(message);
    expect(refresh).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says how many went when all of them did", async () => {
    api.trashSSHItems.mockResolvedValue([{ success: true, path: file.path }]);
    await remove();
    expect(toast.success).toHaveBeenCalledWith("fileManager.itemsMovedToTrash");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("offers to delete for good where there is no trash", async () => {
    api.trashSSHItems
      .mockRejectedValueOnce({
        response: { data: { trashUnavailable: true } },
      })
      .mockResolvedValueOnce([{ success: true, path: file.path }]);
    await remove();
    expect(state.confirm).toHaveBeenCalledWith({
      title: "fileManager.trashUnavailableConfirm",
    });
    expect(api.trashSSHItems).toHaveBeenLastCalledWith(
      "s1",
      [file.path],
      expect.objectContaining({ permanent: true }),
    );
    expect(toast.success).toHaveBeenCalledWith(
      "fileManager.itemsDeletedSuccessfully",
    );
  });
});
