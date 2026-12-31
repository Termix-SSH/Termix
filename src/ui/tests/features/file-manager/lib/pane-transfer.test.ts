import { describe, expect, it, vi } from "vitest";

import type { FileItem } from "@/features/file-manager/host-types";
import type { ConflictChoice } from "@/features/file-manager/lib/name-conflicts";
import {
  canMove,
  childPath,
  copyBetweenPanes,
  parseSourceValue,
  sourceValue,
  targetInsideSource,
  transferRoute,
  type HostCopyApi,
  type PaneEnd,
} from "@/features/file-manager/lib/pane-transfer";

const file = (path: string): FileItem => ({
  name: path.split("/").pop()!,
  path,
  type: "file",
});
const folder = (path: string): FileItem => ({
  ...file(path),
  type: "directory",
});

function fakeApi(
  existing: { name: string; type: "file" | "directory" }[] = [],
) {
  const api = {
    listFiles: vi.fn(async () => existing),
    copyOnHost: vi.fn(
      async (_s: string, _o: string, _d: string, items: unknown[]) =>
        items.map(() => true),
    ),
    copyBetween: vi.fn(
      async (_input: Parameters<HostCopyApi["copyBetween"]>[0]) =>
        "done" as "done" | "failed",
    ),
    makeFolder: vi.fn(async () => undefined),
    moveItem: vi.fn(async () => undefined),
    removeFolder: vi.fn(async () => undefined),
  };
  return api satisfies HostCopyApi;
}

const answer = (choice: ConflictChoice) => vi.fn(async () => choice);

describe("source values", () => {
  it("round trips hosts and this computer", () => {
    expect(sourceValue({ kind: "host", hostId: 9 })).toBe("host:9");
    expect(sourceValue({ kind: "local" })).toBe("local");
    expect(sourceValue(null)).toBe("");
    expect(parseSourceValue("host:9")).toEqual({ kind: "host", hostId: 9 });
    expect(parseSourceValue("local")).toEqual({ kind: "local" });
  });

  it("rejects anything else", () => {
    for (const bad of ["", "host:", "host:abc", "host:-1", "host:1.5", "9"]) {
      expect(parseSourceValue(bad)).toBeNull();
    }
  });
});

describe("transferRoute", () => {
  const host = (sessionId: string | null): PaneEnd => ({
    kind: "host",
    hostId: 1,
    sessionId,
    path: "/a",
  });
  const local = (path: string | null): PaneEnd => ({ kind: "local", path });

  it("picks the route from the two ends", () => {
    expect(transferRoute(host("a"), host("b"))).toBe("between-hosts");
    expect(transferRoute(host("a"), host("a"))).toBe("same-host");
    expect(transferRoute(local("/x"), host("a"))).toBe("upload");
    expect(transferRoute(host("a"), local("/x"))).toBe("download");
  });

  it("is none when a side is not ready", () => {
    expect(transferRoute(host(null), host("b"))).toBe("none");
    expect(transferRoute(local(null), host("a"))).toBe("none");
    expect(transferRoute(host("a"), local(null))).toBe("none");
    expect(transferRoute(local("/x"), local("/y"))).toBe("none");
    expect(transferRoute({ kind: "none" }, host("a"))).toBe("none");
  });

  it("only allows move between host folders", () => {
    expect(canMove("between-hosts")).toBe(true);
    expect(canMove("same-host")).toBe(true);
    expect(canMove("upload")).toBe(false);
    expect(canMove("download")).toBe(false);
    expect(canMove("none")).toBe(false);
  });
});

describe("path helpers", () => {
  it("joins children", () => {
    expect(childPath("/", "a")).toBe("/a");
    expect(childPath("/srv/", "a")).toBe("/srv/a");
  });

  it("finds a target inside a source folder", () => {
    expect(targetInsideSource(["/srv/a"], "/srv/a")).toBe(true);
    expect(targetInsideSource(["/srv/a"], "/srv/a/b")).toBe(true);
    expect(targetInsideSource(["/srv/a"], "/srv/ab")).toBe(false);
  });
});

describe("copyBetweenPanes between hosts", () => {
  const base = {
    from: { sessionId: "L" },
    to: { sessionId: "R", dir: "/dst" },
  };

  it("copies a single file left to right to its full path", async () => {
    const api = fakeApi();
    const onPlanned = vi.fn();
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [file("/src/a.bin")],
      move: false,
      ask: vi.fn(),
      onPlanned,
    });
    expect(result).toBe("done");
    expect(onPlanned).toHaveBeenCalled();
    expect(api.listFiles).toHaveBeenCalledWith("R", "/dst");
    expect(api.copyBetween).toHaveBeenCalledWith({
      sourceSessionId: "L",
      paths: ["/src/a.bin"],
      destSessionId: "R",
      destPath: "/dst/a.bin",
      move: false,
    });
  });

  it("copies right to left and passes move on", async () => {
    const api = fakeApi();
    await copyBetweenPanes(api, {
      from: { sessionId: "R" },
      to: { sessionId: "L", dir: "/home/" },
      items: [file("/dst/b.bin"), folder("/dst/c")],
      move: true,
      ask: vi.fn(),
    });
    expect(api.copyBetween).toHaveBeenCalledWith({
      sourceSessionId: "R",
      paths: ["/dst/b.bin", "/dst/c"],
      destSessionId: "L",
      destPath: "/home",
      move: true,
    });
  });

  it("asks once and applies the answer to all clashes", async () => {
    const api = fakeApi([
      { name: "a.bin", type: "file" },
      { name: "b.bin", type: "file" },
    ]);
    const ask = answer({ action: "overwrite", applyToAll: true });
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [file("/src/a.bin"), file("/src/b.bin")],
      move: false,
      ask,
    });
    expect(result).toBe("done");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(api.copyBetween).toHaveBeenCalledTimes(1);
    expect(api.copyBetween.mock.calls[0][0]).toMatchObject({
      paths: ["/src/a.bin", "/src/b.bin"],
      destPath: "/dst",
    });
  });

  it("skips clashing items", async () => {
    const api = fakeApi([{ name: "a.bin", type: "file" }]);
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [file("/src/a.bin")],
      move: false,
      ask: answer({ action: "skip", applyToAll: false }),
    });
    expect(result).toBe("nothing");
    expect(api.copyBetween).not.toHaveBeenCalled();
  });

  it("stops when the question is cancelled", async () => {
    const api = fakeApi([{ name: "a.bin", type: "file" }]);
    const onPlanned = vi.fn();
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [file("/src/a.bin")],
      move: false,
      ask: vi.fn(async () => null),
      onPlanned,
    });
    expect(result).toBe("cancelled");
    expect(onPlanned).toHaveBeenCalled();
    expect(api.copyBetween).not.toHaveBeenCalled();
  });

  it("keeps both by sending a file to its new name", async () => {
    const api = fakeApi([{ name: "a.bin", type: "file" }]);
    await copyBetweenPanes(api, {
      ...base,
      items: [file("/src/a.bin")],
      move: false,
      ask: answer({ action: "keep-both", applyToAll: false }),
    });
    expect(api.copyBetween).toHaveBeenCalledWith(
      expect.objectContaining({
        paths: ["/src/a.bin"],
        destPath: "/dst/a (1).bin",
      }),
    );
  });

  it("keeps both for a folder through a hidden folder", async () => {
    const api = fakeApi([{ name: "d", type: "directory" }]);
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [folder("/src/d")],
      move: false,
      ask: answer({ action: "keep-both", applyToAll: false }),
      tempName: () => ".tmp1",
    });
    expect(result).toBe("done");
    expect(api.makeFolder).toHaveBeenCalledWith("R", "/dst", ".tmp1");
    expect(api.copyBetween).toHaveBeenCalledWith(
      expect.objectContaining({ paths: ["/src/d"], destPath: "/dst/.tmp1" }),
    );
    expect(api.moveItem).toHaveBeenCalledWith(
      "R",
      "/dst/.tmp1/d",
      "/dst/d (1)",
    );
    expect(api.removeFolder).toHaveBeenCalledWith("R", "/dst/.tmp1");
  });

  it("cleans up the hidden folder when the copy fails", async () => {
    const api = fakeApi([{ name: "d", type: "directory" }]);
    api.copyBetween.mockResolvedValueOnce("failed" as never);
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [folder("/src/d")],
      move: false,
      ask: answer({ action: "keep-both", applyToAll: false }),
      tempName: () => ".tmp1",
    });
    expect(result).toBe("failed");
    expect(api.moveItem).not.toHaveBeenCalled();
    expect(api.removeFolder).toHaveBeenCalledWith("R", "/dst/.tmp1");
  });

  it("reports partial when only some copies work", async () => {
    const api = fakeApi([{ name: "a.bin", type: "file" }]);
    api.copyBetween
      .mockResolvedValueOnce("done" as never)
      .mockResolvedValueOnce("failed" as never);
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [file("/src/a.bin"), file("/src/b.bin")],
      move: false,
      ask: answer({ action: "keep-both", applyToAll: false }),
    });
    expect(result).toBe("partial");
  });

  it("refuses to overwrite a folder with a file", async () => {
    const api = fakeApi([{ name: "a.bin", type: "directory" }]);
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [file("/src/a.bin")],
      move: false,
      ask: answer({ action: "overwrite", applyToAll: false }),
    });
    expect(result).toBe("type-mismatch");
    expect(api.copyBetween).not.toHaveBeenCalled();
  });
});

describe("copyBetweenPanes on one host", () => {
  const base = {
    from: { sessionId: "S" },
    to: { sessionId: "S", dir: "/dst" },
  };

  it("copies with one host call", async () => {
    const api = fakeApi();
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [file("/src/a.bin")],
      move: true,
      ask: vi.fn(),
    });
    expect(result).toBe("done");
    expect(api.copyOnHost).toHaveBeenCalledWith("S", "cut", "/dst", [
      { source: "/src/a.bin", name: "a.bin", overwrite: false },
    ]);
    expect(api.copyBetween).not.toHaveBeenCalled();
  });

  it("keeps both without asking when copying into the same folder", async () => {
    const api = fakeApi([{ name: "a.bin", type: "file" }]);
    const ask = vi.fn();
    await copyBetweenPanes(api, {
      ...base,
      items: [file("/dst/a.bin")],
      move: false,
      ask,
    });
    expect(ask).not.toHaveBeenCalled();
    expect(api.copyOnHost.mock.calls[0][3]).toEqual([
      { source: "/dst/a.bin", name: "a (1).bin", overwrite: false },
    ]);
  });

  it("does nothing when moving a thing onto itself", async () => {
    const api = fakeApi();
    const result = await copyBetweenPanes(api, {
      ...base,
      items: [file("/dst/a.bin")],
      move: true,
      ask: vi.fn(),
    });
    expect(result).toBe("nothing");
    expect(api.listFiles).not.toHaveBeenCalled();
  });

  it("refuses a target inside a source folder", async () => {
    const api = fakeApi();
    const result = await copyBetweenPanes(api, {
      from: { sessionId: "S" },
      to: { sessionId: "S", dir: "/src/d/inner" },
      items: [folder("/src/d")],
      move: false,
      ask: vi.fn(),
    });
    expect(result).toBe("inside-source");
  });

  it("reports failed and partial results", async () => {
    const api = fakeApi();
    api.copyOnHost.mockResolvedValueOnce([false, false]);
    expect(
      await copyBetweenPanes(api, {
        ...base,
        items: [file("/src/a"), file("/src/b")],
        move: false,
        ask: vi.fn(),
      }),
    ).toBe("failed");
    api.copyOnHost.mockResolvedValueOnce([true, false]);
    expect(
      await copyBetweenPanes(api, {
        ...base,
        items: [file("/src/a"), file("/src/b")],
        move: false,
        ask: vi.fn(),
      }),
    ).toBe("partial");
  });
});
