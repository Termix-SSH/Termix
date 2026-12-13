import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../utils/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async () => ({ hasAccess: true }),
    }),
  },
}));

const rows = vi.hoisted(() => ({
  inserted: [] as Array<Record<string, unknown>>,
  updated: [] as Array<{ id: string; patch: Record<string, unknown> }>,
}));

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentOperationRepository: () => ({
    insertRun: async (row: Record<string, unknown>) => {
      rows.inserted.push(row);
    },
    updateRunFrom: async (
      id: string,
      _from: string,
      patch: Record<string, unknown>,
    ) => {
      rows.updated.push({ id, patch });
      return true;
    },
  }),
}));

const { reportTransferJob, startTransferJob } =
  await import("../../../features/file-manager/transfer-jobs.js");
const { jobs } = await import("../../../jobs/jobs.js");

function start(
  transferId: string,
  extra: Partial<Parameters<typeof startTransferJob>[0]> = {},
) {
  startTransferJob({
    transferId,
    userId: "alice",
    sourcePaths: ["/srv/photos.zip"],
    destPath: "/backup",
    move: false,
    sourceHostId: 1,
    destHostId: 2,
    stop: vi.fn(),
    retry: vi.fn(() => true),
    cleanup: vi.fn(async () => true),
    ...extra,
  });
}

beforeEach(() => {
  rows.inserted.length = 0;
  rows.updated.length = 0;
});

describe("file copies as jobs", () => {
  it("starts a job with a plain title, both hosts and a link to the target", async () => {
    start("t-1");
    const job = await jobs.get("alice", "t-1");
    expect(job?.kind).toBe("file-copy");
    expect(job?.title).toEqual({
      key: "jobs.title.copying",
      params: { name: "photos.zip" },
    });
    expect(job?.hostIds).toEqual([1, 2]);
    expect(job?.link).toEqual({
      tabType: "files",
      hostId: 2,
      data: { initialPath: "/backup" },
    });
    expect(await jobs.get("bob", "t-1")).toBeNull();
    expect(rows.inserted).toHaveLength(1);
    expect(rows.inserted[0].origin).toBe(JSON.stringify({ kind: "job" }));
  });

  it("follows bytes and finishes once", async () => {
    start("t-2");
    reportTransferJob({
      transferId: "t-2",
      status: "running",
      bytesTransferred: 50,
      totalBytes: 200,
    });
    let job = await jobs.get("alice", "t-2");
    expect(job?.percent).toBe(25);
    expect(job?.progress).toEqual({ done: 50, total: 200, unit: "bytes" });
    reportTransferJob({ transferId: "t-2", status: "success" });
    job = await jobs.get("alice", "t-2");
    expect(job?.state).toBe("done");
    expect(rows.updated).toEqual([
      { id: "t-2", patch: expect.objectContaining({ status: "success" }) },
    ]);
  });

  it("offers try again only for a retryable failure and never shows the raw error", async () => {
    start("t-3");
    reportTransferJob({ transferId: "t-3", status: "error", retryable: true });
    const job = await jobs.get("alice", "t-3");
    expect(job?.state).toBe("failed");
    expect(job?.can.retry).toBe(true);
    expect(job?.detail).toEqual({ key: "jobs.detail.copyFailed" });
  });

  it("offers clean up when a stop left partial files", async () => {
    const cleanup = vi.fn(async () => true);
    start("t-4", { cleanup });
    reportTransferJob({
      transferId: "t-4",
      status: "cancelled",
      partialDestRemaining: true,
    });
    const job = await jobs.get("alice", "t-4");
    expect(job?.state).toBe("stopped");
    expect(job?.can.cleanup).toBe(true);
    expect(await jobs.cleanup("alice", "t-4")).toBe(true);
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("names the count for several items and the move kind", async () => {
    start("t-5", { sourcePaths: ["/a", "/b", "/c"], move: true });
    const job = await jobs.get("alice", "t-5");
    expect(job?.kind).toBe("file-move");
    expect(job?.title).toEqual({
      key: "jobs.title.movingItems",
      params: { count: 3 },
    });
  });
});
