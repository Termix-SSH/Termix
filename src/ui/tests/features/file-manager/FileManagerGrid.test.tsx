import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { FileManagerGrid } from "@/features/file-manager/FileManagerGrid";
import type { FileItem } from "@/features/file-manager/host-types";
import { createDirectoryPrefetch } from "@/features/file-manager/lib/directory-prefetch";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 29,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * 29,
        size: 29,
      })),
    scrollToIndex: vi.fn(),
    measureElement: () => {},
    measure: () => {},
  }),
}));

const file: FileItem = {
  name: "notes.txt",
  path: "/notes.txt",
  type: "file",
  modified: "2026-09-01",
  owner: "owner",
  permissions: "-rw-r--r--",
};
const props = {
  files: [file],
  selectedFiles: [file],
  viewMode: "list" as const,
  onFileOpen: vi.fn(),
  onSelectionChange: vi.fn(),
  onRefresh: vi.fn(),
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the grid for keyboards and screen readers", () => {
  const files = ["a.txt", "b.txt", "c.txt"].map((name) => ({
    ...file,
    name,
    path: `/${name}`,
  }));

  it.each(["list", "grid"] as const)(
    "points at the current file and gives it the menu key (%s)",
    (viewMode) => {
      const onContextMenu = vi.fn();
      render(
        <FileManagerGrid
          {...props}
          files={files}
          viewMode={viewMode}
          selectedFiles={[files[1]]}
          onContextMenu={onContextMenu}
        />,
      );
      const grid = screen.getByRole("grid", { name: "nav.files" });
      const active = document.getElementById(
        grid.getAttribute("aria-activedescendant")!,
      )!;
      expect(active).toHaveAttribute("data-file-path", "/b.txt");
      expect(active).toHaveAttribute("aria-selected", "true");
      fireEvent.contextMenu(grid, { button: 0 });
      expect(onContextMenu).toHaveBeenLastCalledWith(
        expect.objectContaining({ clientX: expect.any(Number) }),
        files[1],
      );
      fireEvent.contextMenu(grid, { button: 2 });
      expect(onContextMenu.mock.lastCall).toHaveLength(1);
    },
  );

  it("jumps to the ends and goes up without a mouse", () => {
    const onSelectionChange = vi.fn();
    const onNavigateUp = vi.fn();
    render(
      <FileManagerGrid
        {...props}
        files={files}
        selectedFiles={[files[1]]}
        parentPath="/up"
        onNavigateUp={onNavigateUp}
        onSelectionChange={onSelectionChange}
      />,
    );
    // jsdom lays nothing out, so say the grid is on screen.
    screen.getByRole("grid").checkVisibility = () => true;
    fireEvent.keyDown(document, { key: "End" });
    expect(onSelectionChange).toHaveBeenLastCalledWith([files[2]]);
    fireEvent.keyDown(document, { key: "Home" });
    expect(onSelectionChange).toHaveBeenLastCalledWith([files[0]]);
    fireEvent.keyDown(document, { key: "Backspace" });
    fireEvent.keyDown(document, { key: "ArrowUp", altKey: true });
    fireEvent.click(
      screen.getByRole("button", { name: "fileManager.goToParentFolder" }),
    );
    expect(onNavigateUp).toHaveBeenCalledTimes(3);
  });

  it("goes to the last file with End when nothing is selected", () => {
    const onSelectionChange = vi.fn();
    render(
      <FileManagerGrid
        {...props}
        files={files}
        selectedFiles={[]}
        onSelectionChange={onSelectionChange}
      />,
    );
    screen.getByRole("grid").checkVisibility = () => true;
    fireEvent.keyDown(document, { key: "End" });
    expect(onSelectionChange).toHaveBeenLastCalledWith([files[2]]);
  });

  it("sizes a column with the arrow keys", () => {
    render(<FileManagerGrid {...props} />);
    const handle = screen.getAllByRole("separator")[0];
    const before = Number(handle.getAttribute("aria-valuenow"));
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(Number(handle.getAttribute("aria-valuenow"))).toBe(before + 16);
  });
});

describe("remote file rename", () => {
  it("names the search in the empty state only while filtering", () => {
    const { rerender } = render(
      <FileManagerGrid {...props} files={[]} searchQuery="abc" />,
    );
    expect(screen.getByText("fileManager.noSearchResults")).toBeInTheDocument();
    rerender(<FileManagerGrid {...props} files={[]} searchQuery="" />);
    expect(screen.getByText("fileManager.emptyFolder")).toBeInTheDocument();
  });

  it("shows why a folder could not be listed instead of empty (#57)", () => {
    render(
      <FileManagerGrid
        {...props}
        files={[]}
        listError="Could not read this folder: Welcome"
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not read this folder: Welcome",
    );
    expect(screen.queryByText("fileManager.emptyFolder")).toBeNull();
  });

  it.each(["F2", "F6"])("starts rename with %s in the visible pane", (key) => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      document.body,
    );
    const onStartEdit = vi.fn();
    render(<FileManagerGrid {...props} onStartEdit={onStartEdit} />);
    fireEvent.keyDown(document, { key });
    expect(onStartEdit).toHaveBeenCalledExactlyOnceWith(file);
  });

  it("does not rename files in a hidden pane", () => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      null,
    );
    const onStartEdit = vi.fn();
    render(<FileManagerGrid {...props} onStartEdit={onStartEdit} />);
    fireEvent.keyDown(document, { key: "F2" });
    expect(onStartEdit).not.toHaveBeenCalled();
  });

  it("hides metadata while editing and commits the new name", () => {
    const onRename = vi.fn();
    const { rerender } = render(<FileManagerGrid {...props} />);
    expect(screen.getByText(file.modified!)).toBeInTheDocument();
    rerender(
      <FileManagerGrid
        {...props}
        density="compact"
        editingFile={file}
        onRename={onRename}
      />,
    );
    expect(screen.queryByText(file.modified!)).not.toBeInTheDocument();
    expect(screen.queryByText(file.permissions!)).not.toBeInTheDocument();
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "renamed.txt" } });
    // Keys that drive an input method must not save or drop the name.
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Escape", isComposing: true });
    expect(onRename).not.toHaveBeenCalled();
    expect(input).toHaveValue("renamed.txt");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith(file, "renamed.txt");
    rerender(<FileManagerGrid {...props} />);
    expect(screen.getByText(file.modified!)).toBeInTheDocument();
  });

  it("does not open the file when Enter confirms a rename", () => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      document.body,
    );
    const onFileOpen = vi.fn();
    const onRename = vi.fn();
    render(
      <FileManagerGrid
        {...props}
        onFileOpen={onFileOpen}
        editingFile={file}
        onRename={onRename}
      />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "renamed.txt" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith(file, "renamed.txt");
    expect(onFileOpen).not.toHaveBeenCalled();
  });
});

describe("external file drops", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  it.each(["list", "grid"] as const)(
    "uploads dropped folders over a file in %s view",
    (viewMode) => {
      const onUploadItems = vi.fn();
      render(
        <FileManagerGrid
          {...props}
          viewMode={viewMode}
          onUploadItems={onUploadItems}
        />,
      );
      const folder = {
        name: "logs",
        isDirectory: true,
        isFile: false,
      } as FileSystemEntry;
      fireEvent.drop(screen.getByText(file.name), {
        dataTransfer: {
          types: ["Files"],
          files: [],
          getData: () => "",
          items: [{ webkitGetAsEntry: () => folder }],
        },
      });
      expect(onUploadItems).toHaveBeenCalledExactlyOnceWith([folder]);
    },
  );

  it("uploads a plain OS file dropped over a row", () => {
    const onUpload = vi.fn();
    render(<FileManagerGrid {...props} onUpload={onUpload} />);
    const files = [new File(["log"], "app.log")];
    fireEvent.drop(screen.getByText(file.name), {
      dataTransfer: { types: ["Files"], files, items: [], getData: () => "" },
    });
    expect(onUpload).toHaveBeenCalledExactlyOnceWith(files);
  });
});

describe("cancelled outside drag", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });

  it("hides the overlay on Escape", () => {
    render(<FileManagerGrid {...props} onUpload={vi.fn()} />);
    fireEvent.dragEnter(screen.getByText(file.name), {
      dataTransfer: { types: ["Files"], items: [{}], files: [] },
    });
    expect(screen.getByText(/dragFilesToUpload/)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText(/dragFilesToUpload/)).toBeNull();
  });

  it("hides the overlay when the drag goes quiet", () => {
    vi.useFakeTimers();
    render(<FileManagerGrid {...props} onUpload={vi.fn()} />);
    fireEvent.dragEnter(screen.getByText(file.name), {
      dataTransfer: { types: ["Files"], items: [{}], files: [] },
    });
    expect(screen.getByText(/dragFilesToUpload/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.queryByText(/dragFilesToUpload/)).toBeNull();
    vi.useRealTimers();
  });
});

describe("directory prefetch intent", () => {
  const folder: FileItem = {
    name: "folder",
    path: "/folder",
    type: "directory",
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.useRealTimers());

  it.each(["list", "grid"] as const)(
    "waits for deliberate directory hover and cancels on leave in %s view",
    async (viewMode) => {
      const read = vi.fn(async (_path: string) => undefined);
      const scheduler = createDirectoryPrefetch({
        read,
        isCached: () => false,
        run: (task) => {
          void task();
          return true;
        },
      });
      const onFileIntent = vi.fn();
      const { container } = render(
        <FileManagerGrid
          {...props}
          files={[folder, file]}
          selectedFiles={[]}
          viewMode={viewMode}
          onFileIntent={onFileIntent}
          onDirectoryHover={(entry) => scheduler.hover(entry.path)}
          onDirectoryLeave={(entry) => scheduler.cancelIntent(entry.path)}
        />,
      );
      const row = container.querySelector('[data-file-path="/folder"]')!;
      fireEvent.mouseEnter(row);
      await vi.advanceTimersByTimeAsync(50);
      fireEvent.mouseLeave(row);
      await vi.advanceTimersByTimeAsync(200);
      expect(read).not.toHaveBeenCalled();
      fireEvent.mouseEnter(row);
      await vi.advanceTimersByTimeAsync(99);
      expect(read).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(read).toHaveBeenCalledExactlyOnceWith(folder.path);
      expect(onFileIntent).not.toHaveBeenCalled();
      fireEvent.mouseEnter(
        container.querySelector('[data-file-path="/notes.txt"]')!,
      );
      await vi.advanceTimersByTimeAsync(200);
      expect(read).toHaveBeenCalledTimes(1);
      scheduler.dispose();
    },
  );

  it("prefetches a keyboard-focused selection, keeps Enter-to-open, and selects the next row with an arrow", () => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      document.body,
    );
    const onFileIntent = vi.fn();
    const onFileOpen = vi.fn();
    const onSelectionChange = vi.fn();
    const { container, rerender } = render(
      <FileManagerGrid
        {...props}
        files={[folder]}
        selectedFiles={[folder]}
        onFileIntent={onFileIntent}
        onFileOpen={onFileOpen}
        onSelectionChange={onSelectionChange}
      />,
    );
    const grid = container.querySelector<HTMLElement>('[tabindex="0"]')!;
    act(() => grid.focus());
    expect(onFileIntent).toHaveBeenCalledExactlyOnceWith(folder);
    const next = { ...folder, path: "/next", name: "next" };
    rerender(
      <FileManagerGrid
        {...props}
        files={[next, file]}
        selectedFiles={[next]}
        onFileIntent={onFileIntent}
        onFileOpen={onFileOpen}
        onSelectionChange={onSelectionChange}
      />,
    );
    expect(onFileIntent).toHaveBeenLastCalledWith(next);
    fireEvent.keyDown(grid, { key: "ArrowDown" });
    expect(onSelectionChange).toHaveBeenLastCalledWith([file]);
    fireEvent.keyDown(grid, { key: "n" });
    expect(onSelectionChange).toHaveBeenLastCalledWith([file]);
    fireEvent.keyDown(grid, { key: "Enter" });
    expect(onFileOpen).toHaveBeenCalledExactlyOnceWith(next);
  });

  it("keeps click content prefetch and does not prefetch an old selection during pointer focus", () => {
    const onFileIntent = vi.fn();
    render(
      <FileManagerGrid
        {...props}
        files={[folder, file]}
        selectedFiles={[folder]}
        onFileIntent={onFileIntent}
      />,
    );
    fireEvent.click(screen.getByText(file.name));
    expect(onFileIntent).toHaveBeenCalledExactlyOnceWith(file);
  });
});

describe("shortcuts on a non-Latin layout", () => {
  it("copies with Ctrl+C typed on a Russian layout", () => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      document.body,
    );
    const onCopy = vi.fn();
    render(<FileManagerGrid {...props} onCopy={onCopy} />);
    // The C key types "с" (Cyrillic es) there.
    fireEvent.keyDown(document, { key: "с", code: "KeyC", ctrlKey: true });
    expect(onCopy).toHaveBeenCalledWith([file]);
  });
});

describe("the Delete key", () => {
  it("moves to the trash, and Shift+Delete asks to skip it", () => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      document.body,
    );
    const onDelete = vi.fn();
    render(<FileManagerGrid {...props} onDelete={onDelete} />);
    fireEvent.keyDown(document, { key: "Delete", code: "Delete" });
    expect(onDelete).toHaveBeenLastCalledWith([file], { permanent: false });
    fireEvent.keyDown(document, {
      key: "Delete",
      code: "Delete",
      shiftKey: true,
    });
    expect(onDelete).toHaveBeenLastCalledWith([file], { permanent: true });
  });
});

describe("every grid shortcut", () => {
  const show = (
    extra: Partial<typeof props> & Record<string, unknown> = {},
  ) => {
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(
      document.body,
    );
    const actions = {
      onSelectionChange: vi.fn(),
      onRefresh: vi.fn(),
      onFileOpen: vi.fn(),
      onCopy: vi.fn(),
      onCut: vi.fn(),
      onPaste: vi.fn(),
      onUndo: vi.fn(),
      onDownload: vi.fn(),
      onNewFile: vi.fn(),
      onNewFolder: vi.fn(),
      onStartEdit: vi.fn(),
    };
    render(<FileManagerGrid {...props} {...actions} hasClipboard {...extra} />);
    return actions;
  };

  it.each([
    [{ key: "a", ctrlKey: true }, "onSelectionChange", [[file]]],
    [{ key: "A", metaKey: true }, "onSelectionChange", [[file]]],
    [{ key: "Escape" }, "onSelectionChange", [[]]],
    [{ key: "c", ctrlKey: true }, "onCopy", [[file]]],
    [{ key: "x", ctrlKey: true }, "onCut", [[file]]],
    [{ key: "v", ctrlKey: true }, "onPaste", []],
    [{ key: "z", ctrlKey: true }, "onUndo", []],
    [{ key: "d", ctrlKey: true }, "onDownload", [[file]]],
    [{ key: "n", ctrlKey: true }, "onNewFile", []],
    [{ key: "N", ctrlKey: true, shiftKey: true }, "onNewFolder", []],
    [{ key: "Enter" }, "onFileOpen", [file]],
    [{ key: "y", ctrlKey: true }, "onRefresh", []],
    [{ key: "F6" }, "onStartEdit", [file]],
  ] as const)("%o calls %s", (event, action, args) => {
    const actions = show();
    fireEvent.keyDown(document, event);
    expect(actions[action]).toHaveBeenCalledWith(...args);
  });

  it("asks for files on Ctrl+U and uploads what was picked", () => {
    const onUpload = vi.fn();
    const click = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(function (this: HTMLInputElement) {
        Object.defineProperty(this, "files", { value: ["picked"] });
        this.onchange?.({ target: this } as unknown as Event);
      });
    show({ onUpload });
    fireEvent.keyDown(document, { key: "u", ctrlKey: true });
    expect(click).toHaveBeenCalled();
    expect(onUpload).toHaveBeenCalledWith(["picked"]);
  });

  it("leaves keys alone while a field has focus or nothing is picked", () => {
    const actions = show({ selectedFiles: [] });
    fireEvent.keyDown(document, { key: "c", ctrlKey: true });
    fireEvent.keyDown(document, { key: "Delete" });
    fireEvent.keyDown(document, { key: "Enter" });
    expect(actions.onCopy).not.toHaveBeenCalled();
    expect(actions.onFileOpen).not.toHaveBeenCalled();
    const input = document.body.appendChild(document.createElement("input"));
    input.focus();
    fireEvent.keyDown(input, { key: "y", ctrlKey: true });
    expect(actions.onRefresh).not.toHaveBeenCalled();
    input.remove();
  });
});
