import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const props = { sshSessionId: "session", sshHost: { id: 1 } as SSHHost };

beforeEach(() => {
  vi.useFakeTimers();
  download.mockResolvedValue({ content: "" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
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
