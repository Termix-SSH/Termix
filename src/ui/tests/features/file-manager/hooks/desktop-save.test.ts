import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDragToDesktop } from "@/features/file-manager/hooks/useDragToDesktop";
import { useDragToSystemDesktop } from "@/features/file-manager/hooks/useDragToSystemDesktop";
import type { FileItem, SSHHost } from "@/features/file-manager/host-types";

const download = vi.hoisted(() => vi.fn());
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  downloadSSHFile: download,
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
}));

const file: FileItem = { type: "file", path: "/src/empty", name: "empty" };
const other = { ...file, name: "notes", path: "/src/notes" };
const folder: FileItem = { ...file, type: "directory" };
const props = { sshSessionId: "session", sshHost: { id: 1 } as SSHHost };
const api = {
  isElectron: true,
  createTempFile: vi.fn(),
  createTempFolder: vi.fn(),
  startDragToDesktop: vi.fn(),
  cleanupTempFile: vi.fn(),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("electronAPI", api);
  download.mockResolvedValue({ content: "" });
  api.createTempFile.mockResolvedValue({ success: true, tempId: "one" });
  api.createTempFolder.mockResolvedValue({ success: true, tempId: "many" });
  api.startDragToDesktop.mockResolvedValue({ success: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("Electron file saves", () => {
  it.each([false, true])(
    "passes the selected bytes to the shell, multiple=%s",
    async (multiple) => {
      const { result } = renderHook(() => useDragToDesktop(props));
      download
        .mockResolvedValueOnce({ content: "" })
        .mockResolvedValueOnce({ content: "YQ==" });
      const done = vi.fn();
      await act(async () => {
        expect(
          await result.current.dragFilesToDesktop(
            multiple ? [file, folder, other] : [file],
            { onSuccess: done },
          ),
        ).toBe(true);
      });
      expect(download).toHaveBeenCalledWith("session", "/src/empty");
      if (multiple) {
        expect(api.createTempFolder).toHaveBeenCalledWith({
          folderName: expect.stringMatching(/^Files_/),
          files: [
            { relativePath: "empty", content: "", encoding: "base64" },
            { relativePath: "notes", content: "YQ==", encoding: "base64" },
          ],
        });
      } else {
        expect(api.createTempFile).toHaveBeenCalledWith({
          fileName: "empty",
          content: "",
          encoding: "base64",
        });
      }
      expect(done).toHaveBeenCalledOnce();
      expect(result.current.progress).toBe(100);
      await act(async () => vi.advanceTimersByTimeAsync(15000).then(() => {}));
      expect(api.cleanupTempFile).toHaveBeenCalledWith(
        multiple ? "many" : "one",
      );
      expect(result.current.isDragging).toBe(false);
    },
  );

  it.each([[file], [file, other]].map((files) => ({ files })))(
    "rejects a missing download before starting a drag",
    async ({ files }) => {
      download.mockResolvedValueOnce({});
      const { result } = renderHook(() => useDragToDesktop(props));
      const onError = vi.fn();
      await act(async () => {
        expect(
          await result.current.dragFilesToDesktop(files, { onError }),
        ).toBe(false);
      });
      expect(onError).toHaveBeenCalledWith("Unable to get file content");
      expect(api.startDragToDesktop).not.toHaveBeenCalled();
      expect(result.current.isDownloading).toBe(false);
    },
  );
});

describe("browser file saves", () => {
  it("writes a zero byte file to the chosen handle", async () => {
    const write = vi.fn(),
      close = vi.fn();
    const picker = vi
      .fn()
      .mockResolvedValue({ createWritable: async () => ({ write, close }) });
    vi.stubGlobal("showSaveFilePicker", picker);
    const { result } = renderHook(() => useDragToSystemDesktop(props));
    await act(async () => {
      expect(await result.current.handleDragToSystem([file])).toBe(true);
    });
    expect(picker).toHaveBeenCalledWith({
      suggestedName: "empty",
      startIn: "desktop",
    });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ size: 0 }));
    expect(close).toHaveBeenCalledOnce();
    expect(result.current.progress).toBe(100);
    await act(async () => vi.advanceTimersByTimeAsync(1000).then(() => {}));
    expect(result.current.isDownloading).toBe(false);
  });

  it("lets the user cancel before downloading", async () => {
    vi.stubGlobal(
      "showSaveFilePicker",
      vi.fn().mockRejectedValue(new DOMException("Cancelled", "AbortError")),
    );
    const { result } = renderHook(() => useDragToSystemDesktop(props));
    const onError = vi.fn();
    await act(async () => {
      expect(await result.current.handleDragToSystem([file], { onError })).toBe(
        false,
      );
    });
    expect(download).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.isDownloading).toBe(false);
  });
});
