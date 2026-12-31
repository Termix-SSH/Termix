import { beforeEach, describe, expect, it, vi } from "vitest";

const fileManagerApiMock = vi.hoisted(() => ({
  get: vi.fn(async () => ({ data: { files: [], path: "/data" } })),
  post: vi.fn(async () => ({ data: { complete: false } })),
  postForm: vi.fn(
    async (_path?: string, _form?: FormData, _config?: unknown) => ({
      data: {},
    }),
  ),
  put: vi.fn(async () => ({ data: {} })),
  delete: vi.fn(async () => ({ data: {} })),
}));

const streaming = vi.hoisted(() => ({
  downloadFromServer: vi.fn(async () => {}),
}));

vi.mock("@/features/file-manager/api/client", () => ({
  fileManagerApi: () => ({ defaults: {} }),
  getFileManagerApiForSession: () => fileManagerApiMock,
  handleApiError: (error: unknown) => {
    throw error;
  },
  setSessionOrigin: vi.fn(),
  clearSessionOrigin: vi.fn(),
  setSessionFtp: vi.fn(),
  setSessionProtocol: vi.fn(),
  listHosts: async () => [],
  canDownloadFromServer: (sessionId: string) => sessionId.startsWith("stream"),
  downloadFromServer: streaming.downloadFromServer,
  isFtpSession: (sessionId: string) => sessionId.includes("ftp"),
}));
vi.mock("@/api/connection-origin", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveConnectionOrigin: vi.fn(),
}));
vi.mock("@/lib/frontend-logger", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fileLogger: {
    info: vi.fn(),
    success: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock("@/features/file-manager/lib/file-list-request-cache", () => ({
  getCachedFileList: vi.fn(),
  getFileListEpoch: vi.fn(() => 0),
}));
vi.mock("@/features/file-manager/lib/file-content-request-cache", () => ({
  getCachedFileContent: vi.fn(),
  invalidateCachedFileContent: vi.fn(),
}));

import {
  connectSSH,
  downloadSSHFileStream,
  uploadSSHFile,
  listSSHFiles,
  copySSHItem,
  moveSSHItem,
  compressSSHFiles,
  startSSHArchiveExtraction,
  getSSHArchiveExtractionStatus,
} from "@/features/file-manager/api/ssh-file-operations-api";
import {
  getCachedFileList,
  getFileListEpoch,
} from "@/features/file-manager/lib/file-list-request-cache";
import { setSessionOrigin } from "@/features/file-manager/api/client";
import { resolveConnectionOrigin } from "@/api/connection-origin";

it("passes an explicit refresh through to the backend", async () => {
  vi.mocked(getCachedFileList).mockImplementationOnce(
    (_session, _path, loader) => loader(),
  );
  await listSSHFiles("session-refresh", "/data", { force: true });
  expect(getCachedFileList).toHaveBeenCalledWith(
    "session-refresh",
    "/data",
    expect.any(Function),
    true,
  );
  expect(fileManagerApiMock.get).toHaveBeenCalledWith("/listFiles", {
    params: {
      sessionId: "session-refresh",
      path: "/data",
      epoch: "0",
      force: true,
    },
    timeout: 130_000,
  });
});

it("forwards the current session epoch and marks only speculative reads", async () => {
  vi.mocked(getFileListEpoch).mockReturnValueOnce(3);
  vi.mocked(getCachedFileList).mockImplementationOnce(
    (_session, _path, loader) => loader(),
  );
  await listSSHFiles("session-prefetch", "/data", { prefetch: true });
  expect(getFileListEpoch).toHaveBeenLastCalledWith("session-prefetch");
  expect(fileManagerApiMock.get).toHaveBeenLastCalledWith("/listFiles", {
    params: {
      sessionId: "session-prefetch",
      path: "/data",
      epoch: "3",
      prefetch: "true",
    },
    timeout: 130_000,
  });

  vi.mocked(getCachedFileList).mockImplementationOnce(
    (_session, _path, loader) => loader(),
  );
  await listSSHFiles("session-navigation", "/data", { prefetch: false });
  expect(fileManagerApiMock.get).toHaveBeenLastCalledWith("/listFiles", {
    params: { sessionId: "session-navigation", path: "/data", epoch: "0" },
    timeout: 130_000,
  });
});

it("retries once as a forced read when a joined prefetch skipped sudo", async () => {
  const skipped = { response: { data: { prefetchSkippedSudo: true } } };
  vi.mocked(getCachedFileList)
    .mockRejectedValueOnce(skipped)
    .mockImplementationOnce((_s, _p, loader) => loader());
  await listSSHFiles("session-sudo", "/root");
  expect(getCachedFileList).toHaveBeenLastCalledWith(
    "session-sudo",
    "/root",
    expect.any(Function),
    true,
  );
  vi.mocked(getCachedFileList).mockRejectedValueOnce(skipped);
  await expect(
    listSSHFiles("session-sudo", "/root", { prefetch: true }),
  ).rejects.toBe(skipped);
});

describe("connectSSH origin", () => {
  it("connects where the host or the desktop default says", async () => {
    vi.mocked(resolveConnectionOrigin).mockResolvedValueOnce("remote");
    fileManagerApiMock.post.mockClear();

    await connectSSH("7", {
      hostId: 7,
      syncId: "sync-7",
      ip: "10.0.0.7",
      port: 22,
      username: "root",
      connectionOrigin: null,
    });

    expect(resolveConnectionOrigin).toHaveBeenCalledWith({
      connectionOrigin: null,
    });
    expect(setSessionOrigin).toHaveBeenCalledWith("7", "remote");
    const body = (
      fileManagerApiMock.post.mock.calls[0] as unknown[]
    )[1] as Record<string, unknown>;
    expect(body.syncId).toBe("sync-7");
    expect(body).not.toHaveProperty("connectionOrigin");
  });
});

describe("chunked SSH file uploads", () => {
  beforeEach(() => {
    fileManagerApiMock.post.mockClear();
    fileManagerApiMock.postForm.mockClear();
  });

  it("deletes nothing when cancelled between chunks", async () => {
    const controller = new AbortController();
    const file = {
      size: 1.5 * 1024 * 1024 * 1024 + 1,
      slice: vi.fn(() => new Blob(["chunk"])),
    } as unknown as File;
    fileManagerApiMock.delete.mockClear();

    await expect(
      uploadSSHFile(
        "session-1",
        "/uploads",
        "archive.img",
        file,
        undefined,
        undefined,
        () => controller.abort(),
        controller.signal,
      ),
    ).rejects.toThrow();

    expect(fileManagerApiMock.post).toHaveBeenCalledTimes(1);
    expect(fileManagerApiMock.delete).not.toHaveBeenCalled();
  });

  it("sends a big file in one piece where there is no chunk route", async () => {
    const file = new File(["x"], "big.img");
    Object.defineProperty(file, "size", { value: 2 * 1024 ** 3 });

    await uploadSSHFile("ftp-session", "/uploads", "big.img", file);

    expect(fileManagerApiMock.postForm).toHaveBeenCalledTimes(1);
    expect(fileManagerApiMock.post).not.toHaveBeenCalled();
  });

  it("counts the bytes of the file, not of the request around it", async () => {
    const seen: number[] = [];
    fileManagerApiMock.postForm.mockImplementationOnce(
      async (_path, _form, config) => {
        const { onUploadProgress } = config as {
          onUploadProgress: (e: { loaded: number; total: number }) => void;
        };
        onUploadProgress({ loaded: 250, total: 500 });
        onUploadProgress({ loaded: 500, total: 500 });
        return { data: {} };
      },
    );

    await uploadSSHFile(
      "session-1",
      "/uploads",
      "a.txt",
      new File(["data"], "a.txt"),
      undefined,
      undefined,
      (p) => seen.push(p.bytesSent),
    );

    expect(seen).toEqual([2, 4]);
  });

  it("sends raw chunks with the byte offset expected by the server", async () => {
    const fileSize = 1.5 * 1024 * 1024 * 1024 + 1;
    const file = {
      size: fileSize,
      slice: vi.fn(() => new Blob(["chunk"])),
    } as unknown as File;

    await uploadSSHFile("session-1", "/uploads", "archive.img", file);

    expect(fileManagerApiMock.post).toHaveBeenCalledTimes(193);
    expect(fileManagerApiMock.post).toHaveBeenNthCalledWith(
      1,
      "/uploadFileChunk",
      expect.any(Blob),
      {
        params: {
          sessionId: "session-1",
          path: "/uploads",
          fileName: "archive.img",
          offset: 0,
          totalSize: fileSize,
          overwrite: true,
        },
        headers: { "Content-Type": "application/octet-stream" },
        timeout: 0,
        signal: undefined,
      },
    );
    expect(fileManagerApiMock.post).toHaveBeenLastCalledWith(
      "/uploadFileChunk",
      expect.any(Blob),
      expect.objectContaining({
        params: expect.objectContaining({ offset: 1.5 * 1024 * 1024 * 1024 }),
      }),
    );
  });
});

describe("upload cancellation", () => {
  it("passes the protected overwrite decision before the multipart file", async () => {
    await uploadSSHFile(
      "s",
      "/",
      "renamed.txt",
      new File(["data"], "original.txt"),
      undefined,
      undefined,
      undefined,
      undefined,
      false,
    );
    const form = fileManagerApiMock.postForm.mock.calls.at(-1)![1] as FormData;
    expect(form.get("overwrite")).toBe("false");
    expect((form.get("file") as File).name).toBe("renamed.txt");
    expect([...form.keys()].indexOf("overwrite")).toBeLessThan(
      [...form.keys()].indexOf("file"),
    );
  });

  it("does not delete an existing file if the first exclusive chunk is rejected", async () => {
    const controller = new AbortController();
    fileManagerApiMock.delete.mockClear();
    fileManagerApiMock.post.mockRejectedValueOnce(new Error("File exists"));
    const file = {
      size: 2 * 1024 ** 3,
      slice: () => new Blob(["chunk"]),
    } as unknown as File;
    await expect(
      uploadSSHFile(
        "s",
        "/",
        "exists",
        file,
        undefined,
        undefined,
        undefined,
        controller.signal,
        false,
      ),
    ).rejects.toThrow("File exists");
    controller.abort();
    expect(fileManagerApiMock.delete).not.toHaveBeenCalled();
    expect(fileManagerApiMock.post).toHaveBeenLastCalledWith(
      "/uploadFileChunk",
      expect.any(Blob),
      expect.objectContaining({
        params: expect.objectContaining({ overwrite: false, offset: 0 }),
      }),
    );
  });

  it("passes the signal to multipart uploads", async () => {
    const controller = new AbortController();
    await uploadSSHFile(
      "s",
      "/",
      "a.txt",
      new File(["data"], "a.txt"),
      undefined,
      undefined,
      undefined,
      controller.signal,
    );
    expect(fileManagerApiMock.postForm).toHaveBeenLastCalledWith(
      "/uploadFileStream",
      expect.any(FormData),
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it("does not start an already cancelled upload", async () => {
    const controller = new AbortController();
    controller.abort();
    fileManagerApiMock.postForm.mockClear();
    await expect(
      uploadSSHFile(
        "s",
        "/",
        "a.txt",
        new File(["data"], "a.txt"),
        undefined,
        undefined,
        undefined,
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fileManagerApiMock.postForm).not.toHaveBeenCalled();
  });

  it("stops scheduling chunks after cancellation", async () => {
    const controller = new AbortController();
    fileManagerApiMock.post.mockClear();
    const file = {
      size: 2 * 1024 ** 3,
      slice: vi.fn(() => new Blob(["chunk"])),
    } as unknown as File;
    await expect(
      uploadSSHFile(
        "s",
        "/",
        "large.bin",
        file,
        undefined,
        undefined,
        () => controller.abort(),
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fileManagerApiMock.post).toHaveBeenCalledOnce();
    expect(fileManagerApiMock.post).toHaveBeenCalledWith(
      "/uploadFileChunk",
      expect.any(Blob),
      expect.objectContaining({ signal: controller.signal }),
    );
    expect(file.slice).toHaveBeenCalledOnce();
  });
});

describe("download cancellation", () => {
  it("passes the signal to streamed downloads", async () => {
    const controller = new AbortController();
    fileManagerApiMock.post.mockResolvedValueOnce({
      data: new Blob(["x"]),
    } as never);
    // jsdom has no object URLs.
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    await downloadSSHFileStream("s", "/a.txt", undefined, controller.signal);
    expect(fileManagerApiMock.post).toHaveBeenLastCalledWith(
      "/downloadFileStream",
      { sessionId: "s", path: "/a.txt" },
      expect.objectContaining({ signal: controller.signal }),
    );
  });
});

describe("downloads the browser takes over", () => {
  it("checks access, then lets the browser download it", async () => {
    fileManagerApiMock.post.mockClear();
    await expect(downloadSSHFileStream("stream-1", "/etc/hosts")).resolves.toBe(
      "browser",
    );
    expect(fileManagerApiMock.post).toHaveBeenCalledTimes(1);
    expect(fileManagerApiMock.post).toHaveBeenCalledWith("/downloadCheck", {
      sessionId: "stream-1",
      path: "/etc/hosts",
    });
    expect(streaming.downloadFromServer).toHaveBeenCalledWith(
      "stream-1",
      "/etc/hosts",
      "hosts",
    );
  });

  it("stops before the download when the file needs sudo", async () => {
    streaming.downloadFromServer.mockClear();
    fileManagerApiMock.post.mockRejectedValueOnce(
      Object.assign(new Error("403"), {
        response: { status: 403, data: { needsSudo: true } },
      }),
    );
    await expect(
      downloadSSHFileStream("stream-2", "/root/x"),
    ).rejects.toThrow();
    expect(streaming.downloadFromServer).not.toHaveBeenCalled();
  });

  it("skips the sudo check over FTP", async () => {
    fileManagerApiMock.post.mockClear();
    await downloadSSHFileStream("stream-ftp", "/pub/a.iso");
    expect(fileManagerApiMock.post).not.toHaveBeenCalled();
  });
});

describe("copy/move destination decisions", () => {
  it("sends a resolved copy name and explicit overwrite without changing older callers", async () => {
    await copySSHItem("s", "/source/a", "/target", undefined, undefined, {
      name: "a (1)",
      overwrite: false,
    });
    expect(fileManagerApiMock.post).toHaveBeenLastCalledWith(
      "/copyItem",
      expect.objectContaining({ targetName: "a (1)", overwrite: false }),
      { timeout: 0 },
    );
    await copySSHItem("s", "/source/a", "/target", undefined, undefined, {
      name: "a",
      overwrite: true,
    });
    expect(fileManagerApiMock.post).toHaveBeenLastCalledWith(
      "/copyItem",
      expect.objectContaining({ targetName: "a", overwrite: true }),
      { timeout: 0 },
    );
  });
  it("makes move/undo no-clobber by default and overwrite opt-in", async () => {
    await moveSSHItem("s", "/a", "/b");
    expect(fileManagerApiMock.put).toHaveBeenLastCalledWith(
      "/moveItem",
      expect.objectContaining({ overwrite: false }),
      { timeout: 60000 },
    );
    await moveSSHItem("s", "/a", "/b", undefined, undefined, true);
    expect(fileManagerApiMock.put).toHaveBeenLastCalledWith(
      "/moveItem",
      expect.objectContaining({ overwrite: true }),
      { timeout: 60000 },
    );
  });
});

describe("archive operations", () => {
  it("starts an extraction and polls it by operation id", async () => {
    fileManagerApiMock.post.mockResolvedValueOnce({
      data: { operationId: "op/1", extractPath: "/data" },
    } as never);
    await expect(
      startSSHArchiveExtraction("s", "/data/big.zip"),
    ).resolves.toEqual({ operationId: "op/1", extractPath: "/data" });
    expect(fileManagerApiMock.post).toHaveBeenLastCalledWith(
      "/extractArchive/start",
      { sessionId: "s", archivePath: "/data/big.zip", extractPath: undefined },
    );
    fileManagerApiMock.get.mockResolvedValueOnce({
      data: { status: "running", extracted: 3, total: 9 },
    } as never);
    await expect(getSSHArchiveExtractionStatus("s", "op/1")).resolves.toEqual({
      status: "running",
      extracted: 3,
      total: 9,
    });
    expect(fileManagerApiMock.get).toHaveBeenLastCalledWith(
      "/extractArchive/status/op%2F1",
    );
  });
  it("compresses without a client timeout, since many files take minutes", async () => {
    await compressSSHFiles("s", ["/data/a", "/data/b"], "out.zip");
    expect(fileManagerApiMock.post).toHaveBeenLastCalledWith(
      "/compressFiles",
      expect.objectContaining({ paths: ["/data/a", "/data/b"], format: "zip" }),
      { timeout: 0 },
    );
  });
});
