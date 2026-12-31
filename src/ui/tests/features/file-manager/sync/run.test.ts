import { beforeEach, describe, expect, it, vi } from "vitest";
import { jobsStore } from "@/jobs";
import type { SyncEntry, SyncTree } from "../../../../../types/folder-sync.js";

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  download: vi.fn(),
  cancel: vi.fn(),
  mkdir: vi.fn(),
  trash: vi.fn(),
  localMkdir: vi.fn(),
  localTrash: vi.fn(),
  tree: vi.fn(),
  task: vi.fn(),
  log: [] as string[],
}));
let nextId = 0;
vi.mock("@/features/file-manager/api/local-transfer-api", () => ({
  uploadLocalFileToSession: mocks.upload,
  downloadSessionFileToLocal: mocks.download,
  cancelLocalTransfer: mocks.cancel,
  createLocalTransferId: () => `t${++nextId}`,
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  createSSHFolder: mocks.mkdir,
  trashSSHItems: mocks.trash,
}));
vi.mock("@/features/file-manager/lib/local-files", () => ({
  ensureLocalDirectory: mocks.localMkdir,
  trashLocalPaths: mocks.localTrash,
  localSyncTree: mocks.tree,
  localFileHashes: vi.fn(),
}));
vi.mock("@/features/file-manager/api/tasks-api", () => ({
  runTask: mocks.task,
}));

import { planSync } from "@/features/file-manager/sync/plan";
import { isSyncRunning, runSync } from "@/features/file-manager/sync/run";
import type {
  Scan,
  SyncHost,
  SyncSetup,
} from "@/features/file-manager/sync/scan";

const setup: SyncSetup = {
  localPath: "/me/site",
  remotePath: "/srv/site",
  direction: "toHost",
  compare: "time",
  ignore: "",
  deleteExtra: true,
};
const down: SyncSetup = { ...setup, direction: "toComputer" };
const host: SyncHost = {
  sessionId: "s",
  hostId: 1,
  name: "web",
  separator: "/",
};
const tree = (...entries: Array<string | SyncEntry>): SyncTree => ({
  ignoreCase: false,
  windows: false,
  entries: entries.map((entry) =>
    typeof entry !== "string"
      ? entry
      : entry.endsWith("/")
        ? { path: entry.slice(0, -1), type: "folder", size: 0, modified: 0 }
        : { path: entry, type: "file", size: 3, modified: 1000 },
  ),
});
const scanOf = (source: SyncTree, target: SyncTree): Scan => ({
  source,
  target,
  hashes: new Map(),
  plan: planSync(source, target),
});
const options = { concurrency: 2 };
const job = () => jobsStore().list()[0];

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    if (typeof mock === "function") mock.mockReset();
  }
  mocks.log.length = 0;
  mocks.upload.mockImplementation(async (o) => {
    mocks.log.push(`copy ${o.localPath} > ${o.remoteDir} ${o.fileName}`);
  });
  mocks.download.mockImplementation(async (o) => {
    mocks.log.push(`copy ${o.remotePath} > ${o.destPath}`);
  });
  mocks.mkdir.mockImplementation(async (_s, path, name) => {
    mocks.log.push(`mkdir ${path} ${name}`);
  });
  mocks.localMkdir.mockImplementation(async (path) => {
    mocks.log.push(`mkdir ${path}`);
  });
  mocks.trash.mockImplementation(async (_s, paths: string[]) => {
    mocks.log.push(`trash ${paths.join(" ")}`);
    return paths.map((path) => ({ path }));
  });
  mocks.localTrash.mockImplementation(async (paths: string[]) => {
    mocks.log.push(`trash ${paths.join(" ")}`);
    return { trashed: paths, failed: [] };
  });
  jobsStore().stop();
});

const source = tree("d/", "d/new", "same", "old");
const target = tree(
  "same",
  { path: "old", type: "file", size: 9, modified: 0 },
  "x/",
  "x/gone",
  "y",
);

describe("runSync", () => {
  it("makes folders, copies, then deletes on the host", async () => {
    mocks.tree.mockResolvedValue(source);
    expect(await runSync(setup, host, scanOf(source, target), options)).toBe(
      "done",
    );
    expect(mocks.log[0]).toBe("mkdir /srv/site d");
    expect(mocks.log.slice(1, 3).sort()).toEqual([
      "copy /me/site/d/new > /srv/site/d new",
      "copy /me/site/old > /srv/site old",
    ]);
    expect(mocks.log.slice(3)).toEqual(["trash /srv/site/x /srv/site/y"]);
    expect(mocks.trash.mock.calls[0][2]).toEqual({
      permanent: false,
      directories: ["/srv/site/x"],
    });
    const overwrites = Object.fromEntries(
      mocks.upload.mock.calls.map(([o]) => [o.fileName, o.overwrite]),
    );
    expect(overwrites).toEqual({ new: false, old: true });
    expect(mocks.upload.mock.calls[0][0]).toMatchObject({
      keepTime: 1000,
      uploadRoot: "/srv/site",
    });
    expect(job()).toMatchObject({ kind: "file-sync", state: "done" });
  });

  it("does the same the other way, with the computer's own trash", async () => {
    mocks.task.mockImplementation(async (_s, _r, _b, onPage) => {
      onPage({
        done: true,
        events: [
          { kind: "entries", entries: source.entries },
          { kind: "side", ignoreCase: false, windows: false },
        ],
      });
    });
    expect(await runSync(down, host, scanOf(source, target), options)).toBe(
      "done",
    );
    expect(mocks.log[0]).toBe("mkdir /me/site/d");
    expect(mocks.log.slice(1, 3).sort()).toEqual([
      "copy /srv/site/d/new > /me/site/d/new",
      "copy /srv/site/old > /me/site/old",
    ]);
    expect(mocks.log.slice(3)).toEqual(["trash /me/site/x /me/site/y"]);
    expect(mocks.download.mock.calls[0][0]).toMatchObject({
      rootPath: "/me/site",
      expectedSize: 3,
    });
    expect(mocks.trash).not.toHaveBeenCalled();
  });

  it("deletes nothing unless asked", async () => {
    await runSync(
      { ...setup, deleteExtra: false },
      host,
      scanOf(source, target),
      options,
    );
    expect(mocks.log.filter((line) => line.startsWith("trash"))).toEqual([]);
    expect(mocks.tree).not.toHaveBeenCalled();
  });

  it("deletes nothing when a copy failed", async () => {
    mocks.upload.mockRejectedValueOnce(new Error("disk full"));
    expect(await runSync(setup, host, scanOf(source, target), options)).toBe(
      "failed",
    );
    expect(mocks.upload).toHaveBeenCalledTimes(2);
    expect(mocks.trash).not.toHaveBeenCalled();
    expect(job()).toMatchObject({ state: "failed" });
  });

  it("deletes nothing when the source went away meanwhile", async () => {
    mocks.tree.mockResolvedValue(tree());
    expect(await runSync(setup, host, scanOf(source, target), options)).toBe(
      "failed",
    );
    mocks.tree.mockRejectedValue(new Error("unplugged"));
    expect(await runSync(setup, host, scanOf(source, target), options)).toBe(
      "failed",
    );
    expect(mocks.trash).not.toHaveBeenCalled();
  });

  it("keeps what turned up in the source, and never deletes more", async () => {
    mocks.tree.mockResolvedValue(tree("d/", "d/new", "x/", "x/gone"));
    await runSync(setup, host, scanOf(source, target), options);
    expect(mocks.log.at(-1)).toBe("trash /srv/site/y");
  });

  it("empties the target only when that was the plan", async () => {
    const nothing = tree();
    mocks.tree.mockResolvedValue(nothing);
    expect(
      await runSync(setup, host, scanOf(nothing, tree("a")), {
        ...options,
        permanent: true,
      }),
    ).toBe("done");
    expect(mocks.trash.mock.calls[0][2]).toMatchObject({ permanent: true });
  });

  it("says when something could not be deleted", async () => {
    mocks.tree.mockResolvedValue(source);
    mocks.trash.mockResolvedValue([{ path: "a", error: "denied" }]);
    expect(await runSync(setup, host, scanOf(source, target), options)).toBe(
      "failed",
    );
    expect(job().detail).toMatchObject({
      key: "jobs.detail.syncDeletesFailed",
      params: { count: 1 },
    });
  });

  it("stops, and a second sync into one folder waits its turn", async () => {
    let end = () => {};
    mocks.upload.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          end = () => reject(new Error("cancelled"));
        }),
    );
    const scan = scanOf(tree("a", "b", "c"), tree("z"));
    const run = runSync(setup, host, scan, { concurrency: 1 });
    await vi.waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    expect(isSyncRunning(setup, host)).toBe(true);
    expect(isSyncRunning(down, host)).toBe(false);
    expect(await runSync(setup, host, scan, options)).toBe("failed");

    void jobsStore().act(job().id, "stop");
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    end();
    expect(await run).toBe("stopped");
    expect(mocks.upload).toHaveBeenCalledTimes(1);
    expect(mocks.trash).not.toHaveBeenCalled();
    expect(isSyncRunning(setup, host)).toBe(false);
    expect(job().state).toBe("stopped");
  });
});
