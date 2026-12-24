import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestTransferCancel } from "../../../features/file-manager/transfer-cancel.js";
import {
  confirmBytes,
  confirmedBytes,
} from "../../../features/file-manager/transfer-confirmed.js";
import {
  checkHungTransfers,
  finalizeStreamTransferIfDestAtSize,
  probeHungStreamTransfers,
} from "../../../features/file-manager/transfer-hung.js";
import { TransferPause } from "../../../features/file-manager/transfer-pause.js";
import { setPluginCtx } from "../../../features/file-manager/plugin-ctx.js";
import {
  activeTransfers,
  activeXferControls,
  buildCleanupPaths,
  cancelRequestedTransfers,
  createTransferShouldAbort,
  failedProgressPatch,
  finalizeTransfer,
  pauseGates,
  throwIfCancelled,
  trackDestArtifact,
  updateTransfer,
} from "../../../features/file-manager/transfer-state.js";
import {
  deleteSourcePathsAfterSuccess,
  verifyTransferredFile,
} from "../../../features/file-manager/transfer-verify.js";

const NOW = 1_000_000_000;

function add(extra: Record<string, unknown> = {}) {
  activeTransfers.set("t", {
    transferId: "t",
    status: "running",
    phase: "transferring",
    userId: "u",
    startedAt: NOW,
    ...extra,
  });
}
const state = () => activeTransfers.get("t")!;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  setPluginCtx({
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } as never);
});

afterEach(() => {
  finalizeTransfer("t", { status: "cancelled" });
  activeTransfers.clear();
  activeXferControls.clear();
  pauseGates.clear();
  setPluginCtx(null);
  vi.useRealTimers();
});

describe("transfer progress", () => {
  it("never reports more bytes than the file has", () => {
    add({ totalBytes: 100 });
    updateTransfer("t", { bytesTransferred: 140 });
    expect(state().bytesTransferred).toBe(100);
  });

  it("offers a retry only when something was written", () => {
    const snapshot = { requestSnapshot: { sourcePaths: [] } } as never;
    expect(failedProgressPatch(snapshot, {}).retryable).toBe(false);
    expect(
      failedProgressPatch(snapshot, { bytesTransferred: 5 }).retryable,
    ).toBe(true);
  });

  it("keeps the confirmed bytes after an error and drops them after success", () => {
    add();
    confirmBytes("t", "/d/a", 50);
    finalizeTransfer("t", { status: "error" });
    expect(confirmedBytes("t", "/d/a")).toBe(50);
    finalizeTransfer("t", { status: "success" });
    expect(confirmedBytes("t", "/d/a")).toBe(0);
  });
});

describe("what cleanup may remove", () => {
  it("removes only the files the copy made when it knows them", () => {
    add({ method: "item_sftp", destPath: "/dst", sourcePaths: ["/src/a"] });
    trackDestArtifact("t", "/dst/a/one");
    trackDestArtifact("t", "/dst/a/one");
    expect(buildCleanupPaths(state())).toEqual(["/dst/a/one"]);
  });

  it("never names the destination folder itself for a folder copy", () => {
    add({
      method: "item_sftp",
      destPath: "/dst",
      sourcePaths: ["/src/a", "/src/b"],
    });
    expect(buildCleanupPaths(state())).toEqual(["/dst/a", "/dst/b"]);
  });
});

describe("cancel", () => {
  it("refuses another user's transfer", () => {
    add();
    expect(requestTransferCancel("t", "someone")).toBe(false);
    expect(createTransferShouldAbort("t")()).toBe(false);
  });

  it("lets go of a paused copy and closes what is open", () => {
    add();
    const gate = new TransferPause();
    gate.set(true);
    pauseGates.set("t", gate);
    const abort = vi.fn();
    const closeResources = vi.fn(async () => {});
    activeXferControls.set("t", { abort, closeResources });

    expect(requestTransferCancel("t", "u")).toBe(true);
    expect(gate.waiting).toBeNull();
    expect(abort).toHaveBeenCalledOnce();
    expect(closeResources).toHaveBeenCalledOnce();
    expect(() => throwIfCancelled("t")).toThrow();
  });

  it("ends a copy that does not react", () => {
    add({ bytesTransferred: 10 });
    requestTransferCancel("t", "u");
    vi.advanceTimersByTime(8000);
    expect(state()).toMatchObject({
      status: "cancelled",
      partialDestRemaining: true,
      sourceDeleted: false,
    });
    expect(cancelRequestedTransfers.has("t")).toBe(false);
  });
});

describe("transfers that stopped moving", () => {
  it("fails one after 90 quiet seconds", () => {
    add({ method: "stream", totalBytes: 100, bytesTransferred: 10 });
    vi.setSystemTime(NOW + 89_000);
    checkHungTransfers();
    expect(state().status).toBe("running");
    vi.setSystemTime(NOW + 91_000);
    checkHungTransfers();
    expect(state().status).toBe("error");
  });

  it("leaves a paused one alone", () => {
    add();
    const gate = new TransferPause();
    gate.set(true);
    pauseGates.set("t", gate);
    vi.setSystemTime(NOW + 600_000);
    checkHungTransfers();
    expect(state().status).toBe("running");
  });

  it("does not call a move done while the source is still there", () => {
    add({
      method: "stream",
      totalBytes: 100,
      bytesTransferred: 100,
      moveRequested: true,
    });
    checkHungTransfers();
    expect(state().status).toBe("running");
  });

  it("does not trust the size of the file alone", async () => {
    add({ method: "stream", totalBytes: 100 });
    const sftp = {
      stat: (_path: string, cb: (err: null, s: unknown) => void) =>
        cb(null, { size: 100 }),
    } as never;
    const check = () =>
      finalizeStreamTransferIfDestAtSize("t", sftp, "/d", 100);
    expect(await check()).toBe(false);
    confirmBytes("t", "/d", 100);
    expect(await check()).toBe(true);
    expect(state().status).toBe("success");
  });
});

describe("checking the copy", () => {
  // Reads three parts and asks for the status after each, like the page does.
  function verify(copy: string[], onPart: () => void) {
    const sftp = {
      createReadStream: (path: string) =>
        Readable.from(
          (function* () {
            for (const part of path === "/copy" ? copy : ["a", "b", "c"]) {
              if (path === "/copy") onPart();
              yield Buffer.from(part);
            }
          })(),
        ),
    };
    const deps = {
      openDedicatedTransferSession: async () => ({}),
      getSessionSftp: async () => sftp,
    } as never;
    return verifyTransferredFile(deps, "t", {} as never, "/file", "/copy");
  }

  it("does not report success before the checksum matches", async () => {
    add({ method: "stream", totalBytes: 3, bytesTransferred: 3 });
    const seen = new Set<string>();
    const result = verify(["a", "b", "x"], () => {
      checkHungTransfers();
      seen.add(state().status);
    });
    await expect(result).rejects.toThrow("SHA-256 verification failed");
    expect([...seen]).toEqual(["running"]);
  });

  it.each(["stream", "item_sftp", "direct_rsync"])(
    "keeps a long check of a %s transfer running",
    async (method) => {
      add({ method, totalBytes: 3, bytesTransferred: 3, moveRequested: true });
      await verify(["a", "b", "c"], () => {
        vi.setSystemTime(Date.now() + 60_000);
        checkHungTransfers();
      });
      expect(state()).toMatchObject({
        status: "running",
        integrityVerified: true,
      });
    },
  );

  it("fails a check that stops reading, even when the size is right", async () => {
    add({
      method: "stream",
      phase: "verifying",
      totalBytes: 100,
      bytesTransferred: 100,
      destPath: "/copy",
      destSessionId: "browse",
    });
    confirmBytes("t", "/copy", 100);
    vi.setSystemTime(NOW + 91_000);
    await probeHungStreamTransfers({
      sshSessions: { "xfer:t:dst": { isConnected: true } },
      getSessionSftp: async () => ({
        stat: (_path: string, cb: (err: null, s: unknown) => void) =>
          cb(null, { size: 100 }),
      }),
    } as never);
    checkHungTransfers();
    expect(state().status).toBe("error");
  });
});

describe("removing the source of a move", () => {
  it("does not claim the source is gone when a delete fails", async () => {
    add({ moveRequested: true });
    const sftp = {
      lstat: (_path: string, cb: (err: Error) => void) =>
        cb(Object.assign(new Error("denied"), { code: 3 })),
    };
    const deps = { getSessionSftp: async () => sftp } as never;
    await expect(
      deleteSourcePathsAfterSuccess(deps, "t", {} as never, ["/src/a"]),
    ).rejects.toThrow("Could not finish removing the source");
    expect(state().sourceDeleted).toBeUndefined();
  });
});
