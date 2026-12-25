import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getActor, runAsActor } from "../../../plugins/actor.js";
import { startHostTransfer } from "../../../features/file-manager/transfer-engine.js";
import { requestTransferCancel } from "../../../features/file-manager/transfer-cancel.js";
import {
  confirmBytes,
  confirmedBytes,
} from "../../../features/file-manager/transfer-confirmed.js";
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
import { deleteSourcePathsAfterSuccess } from "../../../features/file-manager/transfer-verify.js";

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
  it("lets go of the oldest finished transfers, never a running one", () => {
    add();
    for (let i = 0; i < 300; i++) {
      activeTransfers.set(`old${i}`, { ...state(), transferId: `old${i}` });
      finalizeTransfer(`old${i}`, { status: "success" });
    }
    expect(activeTransfers.size).toBe(200);
    expect(activeTransfers.has("t")).toBe(true);
    expect(activeTransfers.has("old0")).toBe(false);
    expect(activeTransfers.has("old299")).toBe(true);
  });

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

describe("a host to host copy", () => {
  it("runs outside the request that started it", async () => {
    vi.useRealTimers();
    const actor = await new Promise((resolve) => {
      const deps = {
        sshSessions: {},
        openDedicatedTransferSession: async () => {
          resolve(getActor());
          throw new Error("stop here");
        },
        closeDedicatedTransferSession: () => {},
      };
      runAsActor("u", "request", () =>
        startHostTransfer(deps as never, {
          sourceSessionId: "a",
          sourcePaths: ["/big.iso"],
          destSessionId: "b",
          destPath: "/dst",
          userId: "u",
        }),
      );
    });
    expect(actor).toBeUndefined();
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

describe("removing the source of a move", () => {
  it("does not claim the source is gone when a delete fails", async () => {
    add({ moveRequested: true });
    const sftp = {
      lstat: (_path: string, cb: (err: Error) => void) =>
        cb(Object.assign(new Error("denied"), { code: 3 })),
    };
    const deps = {
      openDedicatedTransferSession: async () => ({}),
      getSessionSftp: async () => sftp,
    };
    await expect(
      deleteSourcePathsAfterSuccess({ deps, transferId: "t" } as never, [
        "/src/a",
      ]),
    ).rejects.toThrow("Could not finish removing the source");
    expect(state().sourceDeleted).toBeUndefined();
  });
});
