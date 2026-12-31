import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncEntry } from "../../../../../types/folder-sync.js";

const mocks = vi.hoisted(() => ({
  task: vi.fn(),
  tree: vi.fn(),
  hashes: vi.fn(),
}));
vi.mock("@/features/file-manager/api/tasks-api", () => ({
  runTask: mocks.task,
}));
vi.mock("@/features/file-manager/lib/local-files", () => ({
  localSyncTree: mocks.tree,
  localFileHashes: mocks.hashes,
}));

import {
  hashBatches,
  pathOn,
  scan,
  ScanError,
  type SyncHost,
  type SyncSetup,
} from "@/features/file-manager/sync/scan";

const setup: SyncSetup = {
  localPath: "/me/site",
  remotePath: "/srv/site",
  direction: "toHost",
  compare: "time",
  ignore: "# mine\n*.log\n",
  deleteExtra: false,
};
const host: SyncHost = {
  sessionId: "s",
  hostId: 1,
  name: "web",
  separator: "/",
};
const file = (path: string, size = 1, modified = 0): SyncEntry => ({
  path,
  type: "file",
  size,
  modified,
});

/** Answers the host's tasks: its tree, and a hash per path. */
function answer(
  entries: SyncEntry[],
  end: Record<string, unknown> = {},
  whole = true,
) {
  mocks.task.mockImplementation(
    async (
      _session: string,
      route: string,
      body: { paths?: string[] },
      onPage: (page: object) => void,
    ) => {
      if (route === "/hashFiles") {
        const events = body.paths!.map((path, index) => ({
          kind: "hash",
          index,
          hash: `h:${path.split("/").pop()}`,
        }));
        onPage({ events, done: true });
        return;
      }
      onPage({ events: [{ kind: "entries", entries }], done: false });
      const side = { kind: "side", ignoreCase: false, windows: false };
      onPage({ events: whole ? [side] : [], done: true, ...end });
    },
  );
}

const look = (change: Partial<SyncSetup> = {}, before?: never) =>
  scan(
    { ...setup, ...change },
    host,
    new AbortController().signal,
    undefined,
    before,
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.tree.mockResolvedValue({
    entries: [file("a"), file("b", 2)],
    ignoreCase: false,
    windows: false,
  });
  answer([file("a")]);
});

describe("scan", () => {
  it("reads both sides with the same patterns and plans", async () => {
    const found = await look();
    expect(mocks.tree).toHaveBeenCalledWith(
      "/me/site",
      ["*.log"],
      expect.anything(),
    );
    expect(mocks.task.mock.calls[0].slice(0, 3)).toEqual([
      "s",
      "/listTree",
      { path: "/srv/site", ignore: ["*.log"] },
    ]);
    expect(found.plan.copies.map((c) => c.to)).toEqual(["b"]);
    expect((await look({ direction: "toComputer" })).plan.extras).toHaveLength(
      1,
    );
    expect(mocks.hashes).not.toHaveBeenCalled();
  });

  it.each([
    ["an error", { error: "tooMany" }, true, "tooMany"],
    ["no SFTP", { error: "noSftp" }, true, "noSftp"],
    ["any other error", { error: "boom" }, true, "failed"],
    ["lost entries", { dropped: true }, true, "failed"],
    ["a list without its end", {}, false, "failed"],
  ])("never plans on half a list: %s", async (_name, end, whole, problem) => {
    answer([file("a")], end, whole);
    await expect(look()).rejects.toMatchObject({ problem, side: "remote" });
  });

  it("tells an old server from a failing one", async () => {
    mocks.task.mockRejectedValue({ response: { status: 404 } });
    await expect(look()).rejects.toMatchObject({ problem: "oldServer" });
    mocks.task.mockRejectedValue(new Error("offline"));
    await expect(look()).rejects.toMatchObject({ problem: "failed" });
  });

  it("says which side failed", async () => {
    mocks.tree.mockRejectedValue(new Error("no such folder"));
    const problem = await look().catch((error) => error);
    expect(problem).toBeInstanceOf(ScanError);
    expect(problem).toMatchObject({ problem: "failed", side: "local" });
    mocks.tree.mockRejectedValue(
      Object.assign(new Error("many"), { code: "tooMany" }),
    );
    await expect(look()).rejects.toMatchObject({ problem: "tooMany" });
  });

  it("hashes only files of one size, and not twice", async () => {
    mocks.tree.mockResolvedValue({
      entries: [file("a"), file("b", 2), file("c", 3)],
      ignoreCase: false,
      windows: false,
    });
    answer([file("a", 1, 5e6), file("b", 9), file("c", 3)]);
    mocks.hashes.mockResolvedValue(["h:a", "other"]);
    const first = await look({ compare: "checksum" });
    expect(mocks.hashes).toHaveBeenCalledWith(
      ["/me/site/a", "/me/site/c"],
      expect.anything(),
    );
    expect(first.plan.copies.map((c) => c.to)).toEqual(["b", "c"]);
    expect(first.plan.same).toBe(1);

    mocks.hashes.mockClear();
    mocks.task.mockClear();
    const again = await look({ compare: "checksum" }, first as never);
    expect(mocks.hashes).not.toHaveBeenCalled();
    expect(mocks.task).toHaveBeenCalledTimes(1);
    expect(again.plan.copies).toEqual(first.plan.copies);
  });

  it("fails when the host's hashes do not arrive", async () => {
    mocks.hashes.mockResolvedValue(["h:a"]);
    const list = mocks.task.getMockImplementation()!;
    mocks.task.mockImplementation(async (...args: unknown[]) => {
      if (args[1] === "/listTree") return list(...args);
      (args[3] as (page: object) => void)({
        events: [],
        done: true,
        error: "x",
      });
    });
    await expect(look({ compare: "checksum" })).rejects.toMatchObject({
      problem: "failed",
    });
  });
});

it("builds full paths for each side", () => {
  const windows = { ...host, separator: "\\" };
  const there = { ...setup, localPath: "C:\\site" };
  expect(pathOn(there, windows, "local", "a/b c.txt")).toBe(
    "C:\\site\\a\\b c.txt",
  );
  expect(pathOn(there, windows, "remote", "a/b c.txt")).toBe(
    "/srv/site/a/b c.txt",
  );
});

it("splits hashes into requests that fit", () => {
  const many = Array.from({ length: 1201 }, (_, i) => ({ path: `f${i}` }));
  expect(hashBatches(many).map((b) => b.length)).toEqual([500, 500, 201]);
  const long = Array.from({ length: 5 }, () => ({ path: "x".repeat(9000) }));
  expect(hashBatches(long).map((b) => b.length)).toEqual([2, 2, 1]);
  expect(hashBatches([])).toEqual([]);
});
