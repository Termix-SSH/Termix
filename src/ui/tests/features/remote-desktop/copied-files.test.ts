import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  job: { update: vi.fn(), done: vi.fn(), fail: vi.fn(), stopped: vi.fn() },
  startLocal: vi.fn(),
  bridge: null as null | Record<string, ReturnType<typeof vi.fn>>,
  saveFile: vi.fn(),
}));
vi.mock("@/jobs", () => ({
  jobsStore: () => ({ startLocal: mocks.startLocal }),
}));
vi.mock("@/lib/desktop-bridge", () => ({
  desktopBridge: () => mocks.bridge ?? undefined,
}));
vi.mock("@/lib/save-file", () => ({ saveFile: mocks.saveFile }));

import {
  bringCopiedFiles,
  fileCount,
  zipName,
  type ReadCopied,
} from "@/features/remote-desktop/copied-files";
import type { CopiedFiles } from "@/features/remote-desktop/session-clipboard";

const file = (path: string, size: number | null = 5, directory = false) => ({
  path,
  size,
  modified: 0,
  directory,
});
const one: CopiedFiles = { id: "1", files: [file("top/a.txt")] };
const several: CopiedFiles = {
  id: "1",
  files: [file("top", 0, true), file("top/a.txt"), file("top/b.txt")],
};
const read = vi.fn<ReadCopied>(async (position, onBytes) => {
  onBytes(5);
  return new Blob([`file${position}`]);
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.bridge = null;
  mocks.startLocal.mockReturnValue(mocks.job);
});

describe("files copied in the session", () => {
  it("are counted without their folders", () => {
    expect(fileCount(several)).toBe(2);
  });

  it("have the name of their one folder as a zip", () => {
    expect(zipName(several.files)).toBe("top.zip");
    expect(zipName([file("a"), file("b")])).toBe("files.zip");
    expect(zipName([file("a")])).toBe("files.zip");
  });

  it("come as the file itself when there is one", async () => {
    expect(await bringCopiedFiles(one, read)).toBe("download");
    expect(mocks.saveFile.mock.calls[0][0]).toBe("a.txt");
    expect(mocks.job.done).toHaveBeenCalledOnce();
    expect(mocks.startLocal.mock.calls[0][0].title.params).toEqual({
      name: "a.txt",
    });
  });

  it("come as one zip when there are more", async () => {
    expect(await bringCopiedFiles(several, read)).toBe("download");
    // Their places in the session's list, folders counted.
    expect(read.mock.calls.map(([position]) => position)).toEqual([1, 2]);
    const [name, blob] = mocks.saveFile.mock.calls[0] as [string, Blob];
    expect(name).toBe("top.zip");
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(await zip.file("top/b.txt")!.async("string")).toBe("file2");
  });

  it("go on the clipboard in the desktop app", async () => {
    mocks.bridge = {
      createTempFolder: vi.fn(async () => ({ success: true, tempId: "t" })),
      copyTempFiles: vi.fn(async () => ({ success: true })),
    };
    expect(await bringCopiedFiles(several, read)).toBe("clipboard");
    expect(mocks.bridge.copyTempFiles).toHaveBeenCalledWith("t");
    expect(mocks.bridge.createTempFolder.mock.calls[0][0].files).toEqual([
      { relativePath: "top/a.txt", content: btoa("file1"), encoding: "base64" },
      { relativePath: "top/b.txt", content: btoa("file2"), encoding: "base64" },
    ]);
    expect(mocks.saveFile).not.toHaveBeenCalled();
  });

  it("are a download when the desktop app can't put them there", async () => {
    mocks.bridge = {
      createTempFolder: vi.fn(async () => ({ success: false })),
      copyTempFiles: vi.fn(),
    };
    expect(await bringCopiedFiles(one, read)).toBe("download");
    expect(mocks.bridge.copyTempFiles).not.toHaveBeenCalled();
  });

  it("are too many bytes for one zip", async () => {
    const large = { id: "1", files: [file("a", 2 ** 30), file("b", 1)] };
    expect(await bringCopiedFiles(large, read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(mocks.job.fail).toHaveBeenCalledOnce();
  });

  it("end the job when reading fails or is stopped", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken: ReadCopied = async () => {
      throw new Error("gone");
    };
    expect(await bringCopiedFiles(one, broken)).toBeNull();
    expect(mocks.job.fail).toHaveBeenCalledOnce();
    const slow: ReadCopied = (_position, _onBytes, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(new Error("Stopped"))),
      );
    const stopped = bringCopiedFiles(one, slow);
    mocks.startLocal.mock.lastCall![0].stop();
    expect(await stopped).toBeNull();
    expect(mocks.job.stopped).toHaveBeenCalledOnce();
  });
});
