import { act, renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFilesArchive } from "@/features/file-manager/useFilesArchive";

const api = vi.hoisted(() => ({
  compressSSHFiles: vi.fn(),
  startSSHArchiveExtraction: vi.fn(),
  getSSHArchiveExtractionStatus: vi.fn(),
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => api);
vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

const archive = { name: "a.zip", path: "/srv/a.zip", type: "file" as const };

function setup() {
  const handleRefreshDirectory = vi.fn();
  const state = {
    blockedByLock: () => false,
    sshSessionId: "1",
    t: (key: string) => key,
    mountedRef: { current: true },
    setCompressDialogFiles: vi.fn(),
    compressDialogFiles: [archive],
    currentHost: undefined,
    clearSelection: vi.fn(),
  };
  const { result } = renderHook(() =>
    useFilesArchive(
      state as unknown as Parameters<typeof useFilesArchive>[0],
      { ensureSSHConnection: vi.fn() } as unknown as Parameters<
        typeof useFilesArchive
      >[1],
      { handleRefreshDirectory } as unknown as Parameters<
        typeof useFilesArchive
      >[2],
    ),
  );
  return { result, handleRefreshDirectory };
}

describe("useFilesArchive", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists the folder again when compressing fails", async () => {
    api.compressSSHFiles.mockRejectedValue(new Error("unreadable"));
    const { result, handleRefreshDirectory } = setup();

    await act(() => result.current.handleCompress("out.zip", "zip"));

    expect(handleRefreshDirectory).toHaveBeenCalledOnce();
  });

  it("does not call an archive that lacks a few files a failure", async () => {
    api.compressSSHFiles.mockRejectedValue(
      Object.assign(new Error("some files are missing"), {
        response: { data: { partial: true } },
      }),
    );
    const { result } = setup();

    await act(() => result.current.handleCompress("out.zip", "zip"));

    expect(toast.warning).toHaveBeenCalledWith("some files are missing");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("lists the folder again when extracting fails", async () => {
    api.startSSHArchiveExtraction.mockResolvedValue({ operationId: "op" });
    api.getSSHArchiveExtractionStatus.mockResolvedValue({
      status: "error",
      error: "disk full",
    });
    const { result, handleRefreshDirectory } = setup();

    await act(() => result.current.handleExtractArchive(archive as never));

    expect(handleRefreshDirectory).toHaveBeenCalledOnce();
  });
});
