import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TermixApp } from "@/app-api";
import {
  canDownloadFromServer,
  downloadFromServer,
  fileManagerApp,
  getFileManagerApiForSession,
  getSessionOrigin,
  handleApiError,
  isFtpSession,
  listHosts,
  setFileManagerApp,
  setSessionOrigin,
  setSessionProtocol,
} from "@/features/file-manager/api/client";
import * as data from "@/features/file-manager/api/file-manager-data-api";
import { getSSHHosts } from "@/features/file-manager/api/hosts";
import * as transfer from "@/features/file-manager/api/transfer-api";
import * as mutations from "@/features/file-manager/api/ssh-file-mutations";
import * as local from "@/features/file-manager/api/local-transfer-api";

const events = vi.hoisted(() => ({
  listener: null as null | ((event: Record<string, unknown>) => void),
  off: vi.fn(),
}));
vi.mock("@/features/file-manager/lib/local-events", () => ({
  subscribeLocalEvents: (
    listener: (event: Record<string, unknown>) => void,
  ) => {
    events.listener = listener;
    return events.off;
  },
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

type Mock = ReturnType<typeof vi.fn>;
let client: Record<
  "get" | "post" | "put" | "delete" | "patch" | "postForm",
  Mock
>;
let remote: typeof client;
let answer: unknown;

function makeClient() {
  const reply = vi.fn(async () => ({ data: answer, status: 200, headers: {} }));
  return {
    get: reply,
    post: reply,
    put: reply,
    delete: reply,
    patch: reply,
    postForm: reply,
  };
}

const serverError = {
  message: "Request failed",
  response: { status: 500, data: { error: "boom", code: "E1" } },
};

beforeEach(() => {
  answer = { ok: true };
  client = makeClient();
  remote = makeClient();
  setFileManagerApp({
    api: client,
    apiFor: (origin: string) => (origin === "remote" ? remote : client),
    listHosts: async () => [{ id: 1 }],
    downloadFromApi: vi.fn(async () => {}),
  } as unknown as TermixApp);
});

afterEach(() => {
  setFileManagerApp(null);
  setSessionProtocol("s1", null);
});

function fail() {
  client.get.mockRejectedValue(serverError);
}

describe("file manager client", () => {
  it("needs an active app", () => {
    setFileManagerApp(null);
    expect(() => fileManagerApp()).toThrow("not active");
  });

  it("lists hosts and routes sessions to their server and protocol", async () => {
    expect(await listHosts()).toEqual([{ id: 1 }]);
    setSessionOrigin("r1", "remote");
    expect(getSessionOrigin("r1")).toBe("remote");
    expect(getSessionOrigin("unknown")).toBe("local");
    await getFileManagerApiForSession("r1").get("/listFiles");
    expect(remote.get).toHaveBeenCalledWith("/listFiles");

    setSessionProtocol("s1", "ftp");
    expect(isFtpSession("s1")).toBe(true);
    const ftp = getFileManagerApiForSession("s1");
    await ftp.get("/a");
    await ftp.delete("/b");
    await ftp.post("/c", 1);
    await ftp.put("/d", 2);
    await ftp.patch("/e", 3);
    await ftp.postForm("/f", 4);
    expect(client.get.mock.calls.map((call) => call[0])).toEqual([
      "/ftp/a",
      "/ftp/b",
      "/ftp/c",
      "/ftp/d",
      "/ftp/e",
      "/ftp/f",
    ]);
    setSessionProtocol("s1", "sftp");
    expect(isFtpSession("s1")).toBe(false);
  });

  it("saves files straight from this server only for local sessions", async () => {
    expect(canDownloadFromServer("s1")).toBe(true);
    expect(canDownloadFromServer("r1")).toBe(false);
    setSessionProtocol("s1", "webdav");
    await downloadFromServer("s1", "/etc/hosts", "hosts", undefined, {
      hostId: "3",
    });
    const download = (fileManagerApp() as unknown as { downloadFromApi: Mock })
      .downloadFromApi;
    expect(download).toHaveBeenCalledWith(
      "/webdav/downloadFileStream?sessionId=s1&path=%2Fetc%2Fhosts&hostId=3",
      { fileName: "hosts" },
    );
  });

  it("turns failures into errors with the server message", () => {
    expect(() => handleApiError(serverError, "list")).toThrow("boom");
    try {
      handleApiError(
        { response: { status: 404, data: { message: "gone" } } },
        "x",
      );
    } catch (error) {
      expect(error).toMatchObject({ message: "gone", status: 404 });
    }
    expect(() => handleApiError({ response: {} }, "load")).toThrow(
      "Failed to load",
    );
    expect(() => handleApiError(new Error("net"), "x")).toThrow("net");
    expect(() => handleApiError("weird", "save")).toThrow("Failed to save");
  });
});

describe("recent, pinned and shortcut lists", () => {
  it("calls each route and passes errors on", async () => {
    const calls: Array<[() => Promise<unknown>, string]> = [
      [() => data.getRecentFiles(1), "/recent"],
      [() => data.addRecentFile(1, "/a", "a"), "/recent"],
      [() => data.removeRecentFile(1, "/a"), "/recent"],
      [() => data.getPinnedFiles(1), "/pinned"],
      [() => data.addPinnedFile(1, "/a"), "/pinned"],
      [() => data.removePinnedFile(1, "/a"), "/pinned"],
      [() => data.getFolderShortcuts(1), "/shortcuts"],
      [() => data.addFolderShortcut(1, "/a"), "/shortcuts"],
      [() => data.removeFolderShortcut(1, "/a"), "/shortcuts"],
    ];
    for (const [call, route] of calls) {
      client.get.mockClear();
      expect(await call()).toEqual({ ok: true });
      expect(client.get.mock.calls[0][0]).toBe(route);
    }
    fail();
    for (const [call] of calls) await expect(call()).rejects.toThrow("boom");
  });
});

describe("host to host transfers", () => {
  it("works out progress, speed and time", () => {
    const base = { transferId: "t", status: "running", phase: "transferring" };
    expect(
      transfer.getTransferProgressPercent({
        ...base,
        bytesTransferred: 50,
        totalBytes: 200,
      } as never),
    ).toBe(25);
    expect(
      transfer.getTransferProgressPercent({
        ...base,
        itemsCompleted: 9,
        totalItems: 3,
      } as never),
    ).toBe(100);
    expect(transfer.getTransferProgressPercent(base as never)).toBeUndefined();
    expect(transfer.formatTransferMbPerSec()).toBe("");
    expect(transfer.formatTransferMbPerSec(0.5)).toBe("512 KB/s");
    expect(transfer.formatTransferMbPerSec(12.34)).toBe("12.3 MB/s");
    expect(transfer.formatDurationMs()).toBe("");
    expect(transfer.formatDurationMs(250)).toBe("250ms");
    expect(transfer.formatDurationMs(2500)).toBe("2.5s");
    expect(transfer.formatDurationMs(125000)).toBe("2m 5s");
  });

  it("tracks the rate and notices a stall", () => {
    vi.useFakeTimers();
    try {
      const tracker = transfer.createTransferProgressTracker();
      const status = (bytes?: number) =>
        ({
          transferId: "t",
          status: "running",
          phase: "transferring",
          bytesTransferred: bytes,
        }) as never;
      expect(tracker.update(status(0))).toEqual({
        rate: undefined,
        stalled: false,
      });
      vi.advanceTimersByTime(1000);
      expect(tracker.update(status(1024 * 1024)).rate).toBeCloseTo(1);
      vi.advanceTimersByTime(6000);
      expect(tracker.update(status(1024 * 1024)).stalled).toBe(true);
      expect(tracker.update(status(undefined)).stalled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts, checks, cancels and retries transfers", async () => {
    await transfer.getTransferMethodPreview("a", ["/x"], "b", "/y");
    await transfer.transferToHost("a", ["/x"], "b", "/y", true, "tar", 4);
    await transfer.getTransferStatus("t1");
    await transfer.listActiveTransfers();
    await transfer.cancelTransferToHost("t1");
    await transfer.cleanupCancelledTransfer("t1");
    await transfer.retryTransferToHost("t1");
    await transfer.getTransferRecent(1);
    await transfer.addTransferRecent(1, 2, "/y", "Y");
    expect(client.get.mock.calls.map((call) => call[0])).toEqual([
      "/transferMethodPreview",
      "/transferToHost",
      "/transferStatus/t1",
      "/activeTransfers",
      "/transferCancel/t1",
      "/transferCleanup/t1",
      "/transferRetry/t1",
      "/transfer-recent",
      "/transfer-recent",
    ]);
    expect(client.get.mock.calls[1][1]).toMatchObject({
      move: true,
      methodPreference: "tar",
      parallelSegmentCount: 4,
    });

    fail();
    await expect(transfer.cancelTransferToHost("t1")).resolves.toBeUndefined();
    for (const call of [
      () => transfer.getTransferMethodPreview("a", [], "b", "/"),
      () => transfer.transferToHost("a", [], "b", "/"),
      () => transfer.getTransferStatus("t"),
      () => transfer.listActiveTransfers(),
      () => transfer.cleanupCancelledTransfer("t"),
      () => transfer.retryTransferToHost("t"),
      () => transfer.getTransferRecent(1),
      () => transfer.addTransferRecent(1, 2, "/"),
    ]) {
      await expect(call()).rejects.toThrow("boom");
    }
  });

  it("polls until the transfer ends", async () => {
    const states = ["running", "running", "partial"];
    client.get.mockImplementation(async () => ({
      data: { transferId: "t", status: states.shift(), phase: "transferring" },
    }));
    const seen: string[] = [];
    const done = await transfer.pollTransferUntilComplete(
      "t",
      (status) => seen.push(status.status),
      1,
    );
    expect(done.status).toBe("partial");
    expect(seen).toEqual(["running", "running", "partial"]);
    fail();
    await expect(transfer.pollTransferUntilComplete("t")).rejects.toThrow(
      "boom",
    );
  });
});

describe("file changes on a host", () => {
  it("sends each change to its route", async () => {
    answer = { results: [{ path: "/a" }], archivePath: "/a.zip" };
    await mutations.createSSHFile("s1", "/", "a.txt");
    await mutations.createSSHFolder("s1", "/", "d");
    await mutations.deleteSSHItem("s1", "/a.txt", false);
    await mutations.deleteSSHItem("s1", "/d", true);
    expect(
      await mutations.trashSSHItems("s1", ["/a", "/b"], { permanent: true }),
    ).toEqual([{ path: "/a" }, { path: "/b", error: "No result from server" }]);
    await mutations.cancelDeleteItems("s1", "op");
    await mutations.getSSHTrash("s1");
    await mutations.restoreSSHTrashItem("s1", "a b");
    await mutations.permanentlyDeleteSSHTrashItem("s1", "x");
    await mutations.emptySSHTrash("s1");
    await mutations.updateSSHTrashRetention("s1", 7);
    await mutations.setSudoPassword("s1", "pw");
    await mutations.copySSHItem("s1", "/a", "/b/", 1, "u", {
      name: "a copy",
      overwrite: true,
    });
    await mutations.renameSSHItem("s1", "/d/a", "b");
    await mutations.moveSSHItem("s1", "/a", "/b/a", 1, "u", true);
    await mutations.changeSSHPermissions("s1", "/a", "755");
    await mutations.startSSHArchiveExtraction("s1", "/a.zip");
    await mutations.getSSHArchiveExtractionStatus("s1", "op 1");
    await mutations.compressSSHFiles("s1", ["/a"], "a");
    expect(client.get.mock.calls.map((call) => call[0])).toEqual([
      "/createFile",
      "/createFolder",
      "/deleteItem",
      "/deleteItem",
      "/deleteItems",
      "/deleteItems/cancel",
      "/trash",
      "/trash/a%20b/restore",
      "/trash/x",
      "/trash",
      "/trash-retention",
      "/sudo-password",
      "/copyItem",
      "/renameItem",
      "/moveItem",
      "/changePermissions",
      "/extractArchive/start",
      "/extractArchive/status/op%201",
      "/compressFiles",
    ]);
    expect(client.get.mock.calls.at(-1)?.[1]).toMatchObject({ format: "zip" });

    answer = { results: [true, false] };
    expect(
      await mutations.transferItemsOnHost("s1", "cut", "/dest/", [
        { source: "/a", name: "a", overwrite: false },
        { source: "/b", name: "b", overwrite: false },
      ]),
    ).toEqual([true, false]);
    expect(client.get.mock.calls.at(-1)?.[1]).toMatchObject({
      operation: "move",
    });
  });

  it("passes errors on, and a missing trash as it is", async () => {
    fail();
    for (const call of [
      () => mutations.createSSHFile("s1", "/", "a"),
      () => mutations.createSSHFolder("s1", "/", "d"),
      () => mutations.deleteSSHItem("s1", "/a", false),
      () => mutations.trashSSHItems("s1", ["/a"]),
      () => mutations.getSSHTrash("s1"),
      () => mutations.restoreSSHTrashItem("s1", "x"),
      () => mutations.permanentlyDeleteSSHTrashItem("s1", "x"),
      () => mutations.emptySSHTrash("s1"),
      () => mutations.updateSSHTrashRetention("s1", 1),
      () => mutations.setSudoPassword("s1", "pw"),
      () => mutations.copySSHItem("s1", "/a", "/b"),
      () => mutations.renameSSHItem("s1", "/a", "b"),
      () => mutations.moveSSHItem("s1", "/a", "/b"),
      () => mutations.changeSSHPermissions("s1", "/a", "644"),
      () => mutations.startSSHArchiveExtraction("s1", "/a.zip"),
      () => mutations.getSSHArchiveExtractionStatus("s1", "op"),
      () => mutations.compressSSHFiles("s1", ["/a"], "a", "tar.gz"),
    ]) {
      await expect(call()).rejects.toThrow("boom");
    }
    await expect(mutations.cancelDeleteItems("s1", "op")).resolves.toBe(
      undefined,
    );

    const noTrash = Object.assign(new Error("no trash"), {
      isAxiosError: true,
      response: { status: 409, data: { trashUnavailable: true } },
    });
    client.get.mockRejectedValue(noTrash);
    await expect(mutations.deleteSSHItem("s1", "/a", false)).rejects.toBe(
      noTrash,
    );
    await expect(mutations.trashSSHItems("s1", ["/a"])).rejects.toBe(noTrash);
  });
});

describe("local disk transfers", () => {
  it("uploads with progress and stops listening after", async () => {
    answer = { success: true };
    const progress = vi.fn();
    const upload = local.uploadLocalFileToSession({
      sessionId: "s1",
      remoteDir: "/up",
      localPath: "C:/a.txt",
      fileName: "a.txt",
      hostId: 3,
      transferId: "u1",
      overwrite: false,
      uploadRoot: "/up",
      onProgress: progress,
    });
    events.listener?.({ type: "other" });
    events.listener?.({ type: "progress", transferId: "u1", transferred: 5 });
    await upload;
    expect(progress).toHaveBeenCalledWith({ transferred: 5, total: undefined });
    expect(client.get).toHaveBeenCalledWith(
      "/local/upload",
      expect.objectContaining({
        transferId: "u1",
        origin: "local",
        fields: {
          sessionId: "s1",
          path: "/up",
          hostId: "3",
          overwrite: "false",
          uploadRoot: "/up",
        },
      }),
      { timeout: 0 },
    );
    expect(events.off).toHaveBeenCalled();
  });

  it("downloads and reports backend refusals with their code", async () => {
    answer = { success: true };
    const progress = vi.fn();
    const download = local.downloadSessionFileToLocal({
      sessionId: "s1",
      remotePath: "/a",
      destPath: "C:/a",
      rootPath: "C:/",
      transferId: "d1",
      onProgress: progress,
    });
    events.listener?.({
      type: "progress",
      transferId: "d1",
      transferred: 1,
      total: 2,
    });
    await download;
    expect(progress).toHaveBeenCalledWith({ transferred: 1, total: 2 });

    answer = { success: false, error: "exists", code: "EEXIST" };
    await expect(
      local.downloadSessionFileToLocal({
        sessionId: "s1",
        remotePath: "/a",
        destPath: "C:/a",
        rootPath: "C:/",
      }),
    ).rejects.toMatchObject({ message: "exists", code: "EEXIST" });
    answer = { success: false };
    await expect(
      local.uploadLocalFileToSession({
        sessionId: "s1",
        remoteDir: "/",
        localPath: "a",
        fileName: "a",
      }),
    ).rejects.toThrow("Upload failed");
    await expect(
      local.downloadSessionFileToLocal({
        sessionId: "s1",
        remotePath: "/a",
        destPath: "a",
        rootPath: "/",
      }),
    ).rejects.toThrow("Download failed");
  });

  it("makes ids and cancels quietly", async () => {
    expect(local.createLocalTransferId("x")).toMatch(/^x-\d+-[a-z0-9]+$/);
    fail();
    await expect(local.cancelLocalTransfer("t")).resolves.toBeUndefined();
  });
});

describe("the host list", () => {
  it("gives number ids, so a host can be told apart from the source", async () => {
    setFileManagerApp({
      listHosts: async () => [{ id: "7", name: "box" }],
    } as unknown as TermixApp);
    await expect(getSSHHosts()).resolves.toEqual([{ id: 7, name: "box" }]);
  });
});
