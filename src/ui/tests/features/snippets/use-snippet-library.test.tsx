import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({
  t: (key: string) => key,
  confirm: vi.fn(async () => true),
  copy: vi.fn(async () => true),
  ask: vi.fn(async (): Promise<string[] | null> => []),
  toast: { success: vi.fn(), error: vi.fn() },
  client: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("@/app-api", () => ({
  usePluginApi: () => ({}),
  useTranslation: () => ({ t: h.t }),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => h.confirm,
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: h.copy }));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/features/snippets/snippets-api", () => ({
  createSnippetsApi: () => h.client,
}));

import {
  allFolderNames,
  snippetsIn,
  useSnippetLibrary,
} from "@/features/snippets/use-snippet-library";
import type { Snippet } from "@/features/snippets/types";

function snip(id: number, extra: Partial<Snippet> = {}): Snippet {
  return {
    id,
    userId: "u1",
    name: `s${id}`,
    content: `echo ${id}`,
    description: null,
    folder: null,
    order: id,
    hostFilter: null,
    isNote: false,
    createdAt: "",
    updatedAt: "",
    ...extra,
  } as Snippet;
}

const form = {
  name: " Disk ",
  content: " df -h ",
  description: " ",
  folder: "",
  isNote: false,
  hostIds: [3],
};

beforeEach(() => {
  h.client = {
    list: vi.fn(async () => [snip(1), snip(2), snip(3, { folder: "ops" })]),
    listFolders: vi.fn(async () => [{ id: 1, name: "web" }]),
    create: vi.fn(async () => ({ id: 9 })),
    update: vi.fn(async () => ({})),
    remove: vi.fn(async () => ({})),
    reorder: vi.fn(async () => ({})),
    createFolder: vi.fn(async () => ({})),
    renameFolder: vi.fn(async () => ({})),
    updateFolderMetadata: vi.fn(async () => ({})),
    deleteFolder: vi.fn(async () => ({})),
    export: vi.fn(async () => ({ snippets: [], folders: [] })),
    bulkImport: vi.fn(async () => ({ snippetsImported: 2 })),
  };
  h.confirm.mockResolvedValue(true);
  h.copy.mockResolvedValue(true);
});

afterEach(() => {
  vi.clearAllMocks();
});

async function loaded() {
  const hook = renderHook(() => useSnippetLibrary(true));
  await waitFor(() => expect(hook.result.current.loading).toBe(false));
  return hook;
}

describe("snippet helpers", () => {
  it("lists folder names from rows and snippets once, sorted", () => {
    expect(
      allFolderNames(
        [{ name: "b" } as never, { name: "a" } as never],
        [snip(1, { folder: "b" }), snip(2, { folder: "c" }), snip(3)],
      ),
    ).toEqual(["a", "b", "c"]);
  });

  it("orders a folder by saved order, then name", () => {
    const list = [
      snip(1, { order: 2 }),
      snip(2, { order: 1, name: "z" }),
      snip(3, { order: 1, name: "a" }),
      snip(4, { folder: "x" }),
    ];
    expect(snippetsIn(list, null).map((s) => s.id)).toEqual([3, 2, 1]);
    expect(snippetsIn(list, "x").map((s) => s.id)).toEqual([4]);
  });
});

describe("useSnippetLibrary", () => {
  it("loads snippets and folders", async () => {
    const { result } = await loaded();
    expect(result.current.snippets).toHaveLength(3);
    expect(result.current.folderNames).toEqual(["ops", "web"]);
  });

  it("does not load when turned off", async () => {
    const { result } = renderHook(() => useSnippetLibrary(false));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(h.client.list).not.toHaveBeenCalled();
  });

  it("keeps empty lists when the server sends something else", async () => {
    h.client.list.mockResolvedValueOnce({ nope: true });
    h.client.listFolders.mockResolvedValueOnce(null);
    const { result } = await loaded();
    expect(result.current.snippets).toEqual([]);
    expect(result.current.folders).toEqual([]);
  });

  it("says when loading fails", async () => {
    h.client.list.mockRejectedValueOnce(new Error("down"));
    await loaded();
    expect(h.toast.error).toHaveBeenCalledWith("loadFailed");
  });

  it("creates a snippet with trimmed values and a host filter", async () => {
    const { result } = await loaded();
    let id: number | null = null;
    await act(async () => {
      id = await result.current.saveSnippet(null, form, h.ask);
    });
    expect(id).toBe(9);
    expect(h.client.create).toHaveBeenCalledWith({
      name: "Disk",
      content: "df -h",
      description: null,
      folder: null,
      isNote: false,
      hostFilter: [3],
    });
    expect(h.toast.success).toHaveBeenCalledWith("createSuccess");
  });

  it("updates a snippet and drops the host filter for notes", async () => {
    const { result } = await loaded();
    let id: number | null = null;
    await act(async () => {
      id = await result.current.saveSnippet(
        snip(2),
        { ...form, isNote: true, folder: "ops" },
        h.ask,
      );
    });
    expect(id).toBe(2);
    expect(h.client.update).toHaveBeenCalledWith(
      2,
      expect.objectContaining({ hostFilter: null, folder: "ops" }),
    );
  });

  it("returns null when saving fails", async () => {
    h.client.update.mockRejectedValueOnce(new Error("no"));
    const { result } = await loaded();
    let id: number | null = 1;
    await act(async () => {
      id = await result.current.saveSnippet(snip(2), form, h.ask);
    });
    expect(id).toBeNull();
    expect(h.toast.error).toHaveBeenCalledWith("updateFailed");
  });

  it("merges a save with someone else's, and asks about the same field", async () => {
    const conflict = (extra: Partial<Snippet>) => ({
      response: {
        data: {
          code: "EDIT_CONFLICT",
          changed: Object.keys(extra),
          current: { ...snip(2, extra), editVersion: "now" },
        },
      },
    });
    const { result } = await loaded();
    const save = async (mine: object) => {
      let id: number | null = null;
      const values = { ...form, name: "s2", content: "echo 2", hostIds: [] };
      await act(async () => {
        id = await result.current.saveSnippet(
          snip(2, { editVersion: "old" }),
          { ...values, description: "", ...mine },
          h.ask,
        );
      });
      return id;
    };

    h.client.update.mockRejectedValueOnce(conflict({ content: "theirs" }));
    expect(await save({ name: "mine" })).toBe(2);
    expect(h.ask).not.toHaveBeenCalled();
    expect(h.client.update.mock.calls.map((call) => call[1])).toMatchObject([
      { name: "mine", content: "echo 2", editVersion: "old" },
      { name: "mine", content: "theirs", editVersion: "now" },
    ]);
    expect(h.toast.success).toHaveBeenCalledWith("updateSuccess", {
      description: "mergedWithOthers",
    });

    h.client.update.mockClear();
    h.client.update.mockRejectedValueOnce(conflict({ name: "theirs" }));
    h.ask.mockResolvedValueOnce(null);
    expect(await save({ name: "mine" })).toBeNull();
    expect(h.client.update).toHaveBeenCalledTimes(1);
    expect(h.ask.mock.calls[0]).toMatchObject([{ parts: ["name"] }]);
  });

  it("deletes only after the user agrees", async () => {
    const { result } = await loaded();
    h.confirm.mockResolvedValueOnce(false);
    let ok = true;
    await act(async () => {
      ok = await result.current.deleteSnippet(snip(1));
    });
    expect(ok).toBe(false);
    expect(h.client.remove).not.toHaveBeenCalled();

    await act(async () => {
      ok = await result.current.deleteSnippet(snip(1));
    });
    expect(ok).toBe(true);
    expect(h.client.remove).toHaveBeenCalledWith(1);

    h.client.remove.mockRejectedValueOnce(new Error("x"));
    await act(async () => {
      ok = await result.current.deleteSnippet(snip(1));
    });
    expect(ok).toBe(false);
    expect(h.toast.error).toHaveBeenCalledWith("deleteFailed");
  });

  it("moves a snippet to a folder and reports a failure", async () => {
    const { result } = await loaded();
    await act(async () => {
      await result.current.moveSnippet(snip(1), "ops");
    });
    expect(h.client.update).toHaveBeenCalledWith(1, { folder: "ops" });
    h.client.update.mockRejectedValueOnce(new Error("x"));
    await act(async () => {
      await result.current.moveSnippet(snip(1), null);
    });
    expect(h.toast.error).toHaveBeenCalledWith("updateFailed");
  });

  it("places and shifts snippets inside a folder", async () => {
    const { result } = await loaded();
    await act(async () => {
      await result.current.placeSnippet(snip(2), null, 1);
    });
    expect(h.client.reorder).toHaveBeenLastCalledWith([
      { id: 2, order: 0, folder: "" },
      { id: 1, order: 1, folder: "" },
    ]);

    h.client.reorder.mockClear();
    await act(async () => {
      await result.current.shiftSnippet(result.current.snippets[1], 1);
    });
    expect(h.client.reorder).toHaveBeenCalledTimes(1);

    h.client.reorder.mockClear();
    const top = snippetsIn(result.current.snippets, null)[0];
    await act(async () => {
      await result.current.shiftSnippet(top, -1);
    });
    expect(h.client.reorder).not.toHaveBeenCalled();

    h.client.reorder.mockRejectedValueOnce(new Error("x"));
    await act(async () => {
      await result.current.placeSnippet(snip(1), "ops", null);
    });
    expect(h.toast.error).toHaveBeenCalledWith("reorderFailed");
  });

  it("copies snippet text", async () => {
    const { result } = await loaded();
    await act(async () => {
      await result.current.copySnippet(snip(1));
    });
    expect(h.copy).toHaveBeenCalledWith("echo 1", { secret: "check" });
    expect(h.toast.success).toHaveBeenCalledWith("copySuccess");
    h.copy.mockResolvedValueOnce(false);
    await act(async () => {
      await result.current.copySnippet(snip(1));
    });
    expect(h.toast.error).toHaveBeenCalledWith("copyFailed");
  });

  it("creates, renames and restyles folders", async () => {
    const { result } = await loaded();
    const values = { name: "new", color: "red", icon: "box" as const };
    let ok = false;
    await act(async () => {
      ok = await result.current.saveFolder(null, false, values);
    });
    expect(ok).toBe(true);
    expect(h.client.createFolder).toHaveBeenCalledWith(values);

    h.client.createFolder.mockClear();
    await act(async () => {
      ok = await result.current.saveFolder("ops", false, values);
    });
    expect(h.client.createFolder).toHaveBeenCalledWith({ name: "ops" });
    expect(h.client.renameFolder).toHaveBeenCalledWith("ops", "new");
    expect(h.client.updateFolderMetadata).toHaveBeenCalledWith("new", {
      color: "red",
      icon: "box",
    });

    h.client.renameFolder.mockClear();
    await act(async () => {
      ok = await result.current.saveFolder("new", true, values);
    });
    expect(h.client.renameFolder).not.toHaveBeenCalled();

    h.client.updateFolderMetadata.mockRejectedValueOnce(new Error("x"));
    await act(async () => {
      ok = await result.current.saveFolder("new", true, values);
    });
    expect(ok).toBe(false);
    expect(h.toast.error).toHaveBeenCalledWith("folderEditFailed");
  });

  it("deletes a folder after asking", async () => {
    const { result } = await loaded();
    let ok = false;
    await act(async () => {
      ok = await result.current.deleteFolder("ops");
    });
    expect(ok).toBe(true);
    h.confirm.mockResolvedValueOnce(false);
    await act(async () => {
      ok = await result.current.deleteFolder("ops");
    });
    expect(ok).toBe(false);
    h.client.deleteFolder.mockRejectedValueOnce(new Error("x"));
    await act(async () => {
      ok = await result.current.deleteFolder("ops");
    });
    expect(ok).toBe(false);
    expect(h.toast.error).toHaveBeenCalledWith("folderDeleteFailed");
  });

  it("exports everything as a file", async () => {
    const create = vi.fn(() => "blob:x");
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const { result } = await loaded();
    await act(async () => {
      await result.current.exportAll();
    });
    expect(create).toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith("blob:x");
    expect(h.toast.success).toHaveBeenCalledWith("exportSuccess");

    h.client.export.mockRejectedValueOnce(new Error("x"));
    await act(async () => {
      await result.current.exportAll();
    });
    expect(h.toast.error).toHaveBeenCalledWith("exportFailed");
  });

  it("imports a file and refuses bad ones", async () => {
    const { result } = await loaded();
    const file = (text: string) => ({ text: async () => text }) as File;

    await act(async () => {
      await result.current.importFile(file("{nope"), false);
    });
    await act(async () => {
      await result.current.importFile(file('{"x":1}'), false);
    });
    expect(h.toast.error).toHaveBeenCalledTimes(2);
    expect(h.client.bulkImport).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.importFile(
        file('{"snippets":[{"name":"a"}]}'),
        true,
      );
    });
    expect(h.client.bulkImport).toHaveBeenCalledWith({
      snippets: [{ name: "a" }],
      folders: [],
      overwrite: true,
    });
    expect(h.toast.success).toHaveBeenCalledWith("importSuccess");

    h.client.bulkImport.mockRejectedValueOnce(new Error("x"));
    await act(async () => {
      await result.current.importFile(file('{"folders":[]}'), false);
    });
    expect(h.toast.error).toHaveBeenCalledWith("importFailed");
  });
});
