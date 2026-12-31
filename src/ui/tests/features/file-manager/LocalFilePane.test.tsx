import { SurfaceScope } from "@/components/surface/surface-scope";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { LocalFilePane } from "@/features/file-manager/LocalFilePane";
import {
  LOCAL_FILES_DRAG_MIME,
  REMOTE_FILES_DRAG_MIME,
} from "@/features/file-manager/local-transfer-utils";
import type { LocalFileEntry } from "@/features/file-manager/local-types";

// jsdom has no layout, so render every row instead of a virtual window.
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 34,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * 34,
        size: 34,
      })),
    measureElement: () => {},
    scrollToIndex: () => {},
  }),
}));

const sonnerToast = vi.hoisted(() => {
  const fn = vi.fn() as ReturnType<typeof vi.fn> & Record<string, unknown>;
  fn.success = vi.fn();
  fn.error = vi.fn();
  fn.info = vi.fn();
  fn.warning = vi.fn();
  fn.loading = vi.fn();
  fn.dismiss = vi.fn();
  return fn;
});
vi.mock("sonner", () => ({ toast: sonnerToast }));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts?.count !== undefined ? `${key}:${opts.count}` : key,
  }),
}));

const clientHolder = vi.hoisted(() => ({
  client: null as null | {
    get: (url: string) => Promise<{ data: unknown }>;
    post: (
      url: string,
      body: Record<string, unknown>,
    ) => Promise<{ data: unknown }>;
  },
}));
vi.mock("@/features/file-manager/api/client", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/features/file-manager/api/client")
  >()),
  fileManagerApi: () => clientHolder.client,
}));

const HOME = "/Users/max";

const entries: LocalFileEntry[] = [
  {
    name: "projects",
    path: `${HOME}/projects`,
    type: "directory",
    size: 0,
    modifiedTimestamp: 1_700_000_000_000,
    hidden: false,
  },
  {
    name: "notes.txt",
    path: `${HOME}/notes.txt`,
    type: "file",
    size: 1234,
    modifiedTimestamp: 1_700_000_000_000,
    hidden: false,
  },
  {
    name: ".zshrc",
    path: `${HOME}/.zshrc`,
    type: "file",
    size: 42,
    modifiedTimestamp: 1_700_000_000_000,
    hidden: true,
  },
];

function installElectronApi() {
  const list = vi.fn(async (dirPath: string) => ({
    success: true as const,
    path: dirPath,
    parent:
      dirPath === "/" ? null : dirPath.split("/").slice(0, -1).join("/") || "/",
    entries: dirPath === HOME ? entries : [],
  }));
  const api = {
    isElectron: true,
    localFs: {
      home: vi.fn(async () => ({
        success: true as const,
        home: HOME,
        separator: "/",
        platform: "darwin",
      })),
      list,
      mkdir: vi.fn(async (..._a: unknown[]) => ({
        success: true as const,
        path: "",
      })),
      createFile: vi.fn(async (..._a: unknown[]) => ({
        success: true as const,
        path: "",
      })),
      rename: vi.fn(async (..._a: unknown[]) => ({
        success: true as const,
        path: "",
      })),
      trash: vi.fn(async (..._a: unknown[]) => ({
        success: true as const,
        trashed: 1,
        failed: [],
      })),
      ensureDir: vi.fn(async (..._a: unknown[]) => ({
        success: true as const,
        path: "",
      })),
      walk: vi.fn(async (..._a: unknown[]) => ({ success: true as const })),
      reveal: vi.fn(async (..._a: unknown[]) => ({ success: true as const })),
      open: vi.fn(async (..._a: unknown[]) => ({ success: true as const })),
    },
    localTransfer: {
      upload: vi.fn(),
      download: vi.fn(),
      cancel: vi.fn(),
      onProgress: vi.fn(() => () => {}),
    },
  };
  const routes: Record<
    string,
    (body: Record<string, unknown>) => Promise<unknown>
  > = {
    list: (b) => api.localFs.list(b.path as string),
    mkdir: (b) => api.localFs.mkdir(b.parent, b.name),
    "create-file": (b) =>
      api.localFs.createFile(b.parent as string, b.name as string),
    rename: (b) => api.localFs.rename(b.path as string, b.name as string),
    trash: (b) => api.localFs.trash(b.paths as string[]),
    "ensure-dir": (b) => api.localFs.ensureDir(b.path, b.root),
    walk: (b) => api.localFs.walk(b.paths),
    reveal: (b) => api.localFs.reveal(b.path),
    open: (b) => api.localFs.open(b.path),
  };
  clientHolder.client = {
    get: async () => ({ data: await api.localFs.home() }),
    post: async (url, body) => {
      const route = url.replace("/local/", "");
      return { data: await routes[route](body) };
    },
  };
  (window as unknown as { electronAPI: unknown }).electronAPI = api;
  (window as unknown as { IS_ELECTRON: boolean }).IS_ELECTRON = true;
  return api;
}

function makeDataTransfer(
  types: string[],
  data: Record<string, string> = {},
): DataTransfer {
  const store: Record<string, string> = { ...data };
  return {
    types,
    dropEffect: "none",
    effectAllowed: "all",
    files: [] as unknown as FileList,
    items: [] as unknown as DataTransferItemList,
    getData: (type: string) => store[type] ?? "",
    setData: (type: string, value: string) => {
      store[type] = value;
      if (!types.includes(type)) types.push(type);
    },
    clearData: vi.fn(),
    setDragImage: vi.fn(),
  } as unknown as DataTransfer;
}

describe("LocalFilePane", () => {
  beforeEach(() => {
    localStorage.clear();
    installElectronApi();
  });

  afterEach(() => {
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it("lists the home directory on mount and remembers the last path", async () => {
    render(<LocalFilePane onRemoteItemsDropped={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );
    expect(
      screen.getByText("fileManager.localItemCount:3"),
    ).toBeInTheDocument();
    expect(localStorage.getItem("termix:file-manager:local-pane:path")).toBe(
      HOME,
    );
  });

  it("navigates into a folder on double click", async () => {
    const api = installElectronApi();
    render(<LocalFilePane onRemoteItemsDropped={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const row = document.querySelector(`[data-local-path="${HOME}/projects"]`);
    expect(row).not.toBeNull();
    fireEvent.click(row!, { detail: 2 });

    await waitFor(() =>
      expect(api.localFs.list).toHaveBeenCalledWith(`${HOME}/projects`),
    );
  });

  it("accepts remote-grid drops and hands paths to the parent", async () => {
    const onRemoteItemsDropped = vi.fn();
    render(<LocalFilePane onRemoteItemsDropped={onRemoteItemsDropped} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const pane = screen.getByTestId("local-file-pane");
    const payload = JSON.stringify({
      type: "internal_files",
      files: ["/srv/app/a.log", "/srv/app/dir"],
    });
    const dataTransfer = makeDataTransfer(
      [REMOTE_FILES_DRAG_MIME, "text/plain"],
      { "text/plain": payload, [REMOTE_FILES_DRAG_MIME]: "1" },
    );

    fireEvent.dragEnter(pane, { dataTransfer });
    expect(
      screen.getByText("fileManager.dropToDownloadHere"),
    ).toBeInTheDocument();

    fireEvent.drop(pane, { dataTransfer });
    expect(onRemoteItemsDropped).toHaveBeenCalledWith(
      ["/srv/app/a.log", "/srv/app/dir"],
      HOME,
    );
    expect(
      screen.queryByText("fileManager.dropToDownloadHere"),
    ).not.toBeInTheDocument();
  });

  it("drops onto a folder row download into that folder", async () => {
    const onRemoteItemsDropped = vi.fn();
    render(<LocalFilePane onRemoteItemsDropped={onRemoteItemsDropped} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const folderRow = document.querySelector(
      `[data-local-path="${HOME}/projects"]`,
    )!;
    const payload = JSON.stringify({
      type: "internal_files",
      files: ["/srv/app/a.log"],
    });
    const dataTransfer = makeDataTransfer(
      [REMOTE_FILES_DRAG_MIME, "text/plain"],
      { "text/plain": payload, [REMOTE_FILES_DRAG_MIME]: "1" },
    );
    fireEvent.dragOver(folderRow, { dataTransfer });
    fireEvent.drop(folderRow, { dataTransfer });
    expect(onRemoteItemsDropped).toHaveBeenCalledWith(
      ["/srv/app/a.log"],
      `${HOME}/projects`,
    );
  });

  it("hides dotfiles when hidden files are toggled off", async () => {
    render(<LocalFilePane onRemoteItemsDropped={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );
    expect(
      document.querySelector(`[data-local-path="${HOME}/.zshrc"]`),
    ).not.toBeNull();

    fireEvent.click(screen.getByTitle("fileManager.localHideHidden"));
    expect(
      document.querySelector(`[data-local-path="${HOME}/.zshrc"]`),
    ).toBeNull();
    expect(
      screen.getByText("fileManager.localItemCount:2"),
    ).toBeInTheDocument();
  });

  it("opens a context menu for a row with entry actions", async () => {
    const onUploadToRemote = vi.fn();
    render(
      <LocalFilePane
        onRemoteItemsDropped={vi.fn()}
        onUploadToRemote={onUploadToRemote}
      />,
    );
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const row = document.querySelector(
      `[data-local-path="${HOME}/notes.txt"]`,
    )!;
    fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });

    const menu = screen.getByTestId("local-file-context-menu");
    expect(menu).toBeInTheDocument();
    expect(screen.getByText("fileManager.localOpen")).toBeInTheDocument();
    expect(screen.getByText("fileManager.rename")).toBeInTheDocument();
    expect(
      screen.getByText("fileManager.localMoveToTrash"),
    ).toBeInTheDocument();
    // Background-only actions are not offered for a row.
    expect(screen.queryByText("fileManager.newFolder")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("fileManager.localUploadToRemote"));
    expect(onUploadToRemote).toHaveBeenCalledWith([`${HOME}/notes.txt`]);
    expect(
      screen.queryByTestId("local-file-context-menu"),
    ).not.toBeInTheDocument();
  });

  it("reports the picked paths to the page", async () => {
    const onSelectionChange = vi.fn();
    render(
      <LocalFilePane
        onRemoteItemsDropped={vi.fn()}
        onSelectionChange={onSelectionChange}
      />,
    );
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
    fireEvent.click(
      document.querySelector(`[data-local-path="${HOME}/notes.txt"]`)!,
    );
    expect(onSelectionChange).toHaveBeenLastCalledWith([`${HOME}/notes.txt`]);
  });

  it("acts on the whole selection when right-clicking a selected row", async () => {
    const onUploadToRemote = vi.fn();
    render(
      <LocalFilePane
        onRemoteItemsDropped={vi.fn()}
        onUploadToRemote={onUploadToRemote}
      />,
    );
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const projects = document.querySelector(
      `[data-local-path="${HOME}/projects"]`,
    )!;
    const notes = document.querySelector(
      `[data-local-path="${HOME}/notes.txt"]`,
    )!;
    fireEvent.click(projects);
    fireEvent.click(notes, { metaKey: true });
    fireEvent.contextMenu(notes, { clientX: 40, clientY: 50 });

    fireEvent.click(screen.getByText("fileManager.localUploadToRemoteMany:2"));
    expect(onUploadToRemote).toHaveBeenCalledWith(
      expect.arrayContaining([`${HOME}/projects`, `${HOME}/notes.txt`]),
    );
    expect(onUploadToRemote.mock.calls[0][0]).toHaveLength(2);
  });

  it("offers folder-level actions on the background and creates a file", async () => {
    const api = installElectronApi();
    render(<LocalFilePane onRemoteItemsDropped={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const body = screen
      .getByText("fileManager.localItemCount:3")
      .closest('[data-testid="local-file-pane"]')!
      .querySelector(".thin-scrollbar")!;
    fireEvent.contextMenu(body, { clientX: 100, clientY: 200 });

    expect(screen.getByText("fileManager.newFolder")).toBeInTheDocument();
    expect(screen.getByText("fileManager.refresh")).toBeInTheDocument();
    expect(screen.queryByText("fileManager.rename")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("fileManager.newFile"));
    const input = screen.getByPlaceholderText("fileManager.newFile");
    fireEvent.change(input, { target: { value: "todo.md" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(api.localFs.createFile).toHaveBeenCalledWith(HOME, "todo.md"),
    );
  });

  it("walks the rows with the arrow keys and opens the menu of the current one", async () => {
    installElectronApi();
    render(<LocalFilePane onRemoteItemsDropped={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );
    const grid = screen.getByRole("grid");
    const picked = () =>
      [...grid.querySelectorAll('[aria-selected="true"]')].map((row) => row.id);
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    const [first] = picked();
    expect(grid).toHaveAttribute("aria-activedescendant", first);
    fireEvent.keyDown(grid, { key: "ArrowDown", shiftKey: true });
    expect(picked()).toHaveLength(2);
    expect(grid.getAttribute("aria-activedescendant")).toBe(picked()[1]);
    fireEvent.keyDown(grid, { key: "End" });
    expect(picked()).toHaveLength(1);
    fireEvent.contextMenu(grid, { button: 0 });
    expect(screen.getByText("fileManager.rename")).toBeInTheDocument();
  });

  it("renames inline from the context menu", async () => {
    const api = installElectronApi();
    render(<LocalFilePane onRemoteItemsDropped={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const row = document.querySelector(
      `[data-local-path="${HOME}/notes.txt"]`,
    )!;
    fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });
    fireEvent.click(screen.getByText("fileManager.rename"));

    const input = screen.getByDisplayValue("notes.txt");
    fireEvent.change(input, { target: { value: "renamed.txt" } });
    // An Enter that picks a word from an input method does not save yet.
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(input).toBeInTheDocument();
    expect(api.localFs.rename).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(api.localFs.rename).toHaveBeenCalledWith(
        `${HOME}/notes.txt`,
        "renamed.txt",
      ),
    );
  });

  it("asks for confirmation before moving to the trash", async () => {
    const api = installElectronApi();
    render(
      <SurfaceScope>
        <LocalFilePane onRemoteItemsDropped={vi.fn()} />
      </SurfaceScope>,
    );
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const row = document.querySelector(
      `[data-local-path="${HOME}/notes.txt"]`,
    )!;
    fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });
    fireEvent.click(screen.getByText("fileManager.localMoveToTrash"));

    // Nothing is trashed until the question is answered.
    expect(api.localFs.trash).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("fileManager.localTrashConfirmSingle"),
    ).toBeInTheDocument();
    const buttons = within(dialog).getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() =>
      expect(api.localFs.trash).toHaveBeenCalledWith([`${HOME}/notes.txt`]),
    );
  });

  it("shows a pinned .. entry that goes up on double click and accepts drops", async () => {
    const api = installElectronApi();
    const onRemoteItemsDropped = vi.fn();
    render(<LocalFilePane onRemoteItemsDropped={onRemoteItemsDropped} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const parentRow = document.querySelector("[data-parent-entry]");
    expect(parentRow).not.toBeNull();
    // It is the first row, above the real entries.
    const firstRow = screen
      .getByTestId("local-file-pane")
      .querySelector(".thin-scrollbar > *");
    expect(firstRow).toContainElement(parentRow as HTMLElement);

    const payload = JSON.stringify({
      type: "internal_files",
      files: ["/srv/app/a.log"],
    });
    const dataTransfer = makeDataTransfer(
      [REMOTE_FILES_DRAG_MIME, "text/plain"],
      { "text/plain": payload, [REMOTE_FILES_DRAG_MIME]: "1" },
    );
    fireEvent.dragOver(parentRow!, { dataTransfer });
    fireEvent.drop(parentRow!, { dataTransfer });
    expect(onRemoteItemsDropped).toHaveBeenCalledWith(
      ["/srv/app/a.log"],
      "/Users",
    );

    fireEvent.click(parentRow!, { detail: 2 });
    await waitFor(() =>
      expect(api.localFs.list).toHaveBeenCalledWith("/Users"),
    );
  });

  it("lets the header context menu hide and show columns", async () => {
    render(<LocalFilePane onRemoteItemsDropped={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const kindHeader = screen.getByText("fileManager.kind");
    const kindCellsBefore = document.querySelectorAll(
      `[data-local-path="${HOME}/notes.txt"] > span`,
    ).length;

    fireEvent.contextMenu(kindHeader, { clientX: 300, clientY: 60 });
    const menu = screen.getByTestId("column-visibility-menu");
    expect(menu).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "fileManager.kind" }),
    );

    // The sortable header button is gone; only the menu's checkbox remains.
    expect(
      screen.queryByRole("button", { name: "fileManager.kind" }),
    ).toBeNull();
    expect(
      document.querySelectorAll(`[data-local-path="${HOME}/notes.txt"] > span`)
        .length,
    ).toBe(kindCellsBefore - 1);
    expect(
      JSON.parse(
        localStorage.getItem("termix:file-manager:columns:local:hidden")!,
      ),
    ).toEqual(["kind"]);
  });

  it("ignores OS file drags (those belong to the remote grid)", async () => {
    const onRemoteItemsDropped = vi.fn();
    render(<LocalFilePane onRemoteItemsDropped={onRemoteItemsDropped} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const pane = screen.getByTestId("local-file-pane");
    const dataTransfer = makeDataTransfer(["Files"]);
    fireEvent.dragEnter(pane, { dataTransfer });
    expect(
      screen.queryByText("fileManager.dropToDownloadHere"),
    ).not.toBeInTheDocument();
    fireEvent.drop(pane, { dataTransfer });
    expect(onRemoteItemsDropped).not.toHaveBeenCalled();
  });

  it("puts a typed payload on drags that start in the pane", async () => {
    render(<LocalFilePane onRemoteItemsDropped={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
    );

    const row = document.querySelector(`[data-local-path="${HOME}/notes.txt"]`);
    expect(row).not.toBeNull();

    const dataTransfer = makeDataTransfer([]);
    fireEvent.dragStart(row!, { dataTransfer });
    expect(dataTransfer.types).toContain(LOCAL_FILES_DRAG_MIME);
    expect(JSON.parse(dataTransfer.getData("text/plain"))).toEqual({
      type: "local_files",
      paths: [`${HOME}/notes.txt`],
    });
  });

  describe("keys on the rows", () => {
    const open = async () => {
      const api = installElectronApi();
      render(
        <SurfaceScope>
          <LocalFilePane onRemoteItemsDropped={vi.fn()} />
        </SurfaceScope>,
      );
      await waitFor(() =>
        expect(screen.getByDisplayValue(HOME)).toBeInTheDocument(),
      );
      const grid = screen.getByRole("grid");
      const press = (key: string, more: object = {}) =>
        fireEvent.keyDown(grid, { key, ...more });
      const picked = () =>
        grid.querySelectorAll('[aria-selected="true"]').length;
      return { api, press, picked };
    };

    it("Enter opens the picked folder and Backspace goes back up", async () => {
      const { api, press } = await open();
      press("ArrowDown");
      press("Enter");
      await waitFor(() =>
        expect(api.localFs.list).toHaveBeenLastCalledWith(`${HOME}/projects`),
      );
      await waitFor(() =>
        expect(
          screen.getByDisplayValue(`${HOME}/projects`),
        ).toBeInTheDocument(),
      );
      press("Backspace");
      await waitFor(() =>
        expect(api.localFs.list).toHaveBeenLastCalledWith(HOME),
      );
    });

    it("Alt and arrow up goes to the parent folder", async () => {
      const { api, press } = await open();
      press("ArrowUp", { altKey: true });
      await waitFor(() =>
        expect(api.localFs.list).toHaveBeenLastCalledWith("/Users"),
      );
    });

    it("F2 renames the one picked item", async () => {
      const { press } = await open();
      press("End");
      press("F2");
      expect(
        screen.getByRole("textbox", { name: "fileManager.newNameFor" }),
      ).toBeInTheDocument();
    });

    it.each([
      ["Delete", {}],
      ["Backspace", { ctrlKey: true }],
      ["Backspace", { metaKey: true }],
    ])("%s %o asks before trashing", async (key, more) => {
      const { press } = await open();
      press("End");
      press(key, more);
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    });

    it("Ctrl+A picks everything shown and Escape drops it", async () => {
      const { press, picked } = await open();
      press("a", { ctrlKey: true });
      expect(picked()).toBe(entries.length);
      press("Escape");
      expect(picked()).toBe(0);
    });

    it("F5 lists the folder again", async () => {
      const { api, press } = await open();
      const before = api.localFs.list.mock.calls.length;
      press("F5");
      await waitFor(() =>
        expect(api.localFs.list.mock.calls.length).toBe(before + 1),
      );
    });
  });
});
