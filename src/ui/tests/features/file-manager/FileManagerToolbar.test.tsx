import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { FileManagerToolbar } from "@/features/file-manager/FileManagerToolbar";

const props: React.ComponentProps<typeof FileManagerToolbar> = {
  t: (key) => key,
  currentPath: "/home/alice",
  navIndex: 0,
  navHistoryLength: 1,
  isLoading: false,
  sshSessionId: "session",
  selectedFiles: [],
  searchQuery: "report",
  setSearchQuery: vi.fn(),
  viewMode: "list",
  setViewMode: vi.fn(),
  density: "comfortable",
  setDensity: vi.fn(),
  sortBy: "name",
  setSortBy: vi.fn(),
  sortOrder: "asc",
  setSortOrder: vi.fn(),
  setMobileSidebarOpen: vi.fn(),
  goBack: vi.fn(),
  goForward: vi.fn(),
  goUp: vi.fn(),
  navigateTo: vi.fn(),
  handleRefreshDirectory: vi.fn(),
  handleDeleteFiles: vi.fn(),
  handleCopyFiles: vi.fn(),
  handleFilesDropped: vi.fn(),
  handleCreateNewFolder: vi.fn(),
  handleCreateNewFile: vi.fn(),
};

function toolbar(visible = true) {
  const view = render(<FileManagerToolbar {...props} />);
  const input = view.getByPlaceholderText(
    "fileManager.searchFiles",
  ) as HTMLInputElement;
  Object.defineProperty(input, "checkVisibility", { value: () => visible });
  return { ...view, input };
}

afterEach(cleanup);

describe("file search shortcut", () => {
  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "focuses and selects the search query with %j",
    (modifier) => {
      const { input } = toolbar();
      expect(fireEvent.keyDown(document, { key: "f", ...modifier })).toBe(
        false,
      );
      expect(input).toHaveFocus();
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6]);
    },
  );

  it("does not handle the shortcut in a hidden tab", () => {
    const { input } = toolbar(false);
    expect(fireEvent.keyDown(document, { key: "f", ctrlKey: true })).toBe(true);
    expect(input).not.toHaveFocus();
  });

  it("leaves editor and dialog shortcuts alone", () => {
    const { input } = toolbar();
    render(
      <>
        <textarea aria-label="editor" />
        <div role="dialog">
          <button>Dialog action</button>
        </div>
      </>,
    );
    for (const target of [
      screen.getByLabelText("editor"),
      screen.getByText("Dialog action"),
    ]) {
      target.focus();
      expect(fireEvent.keyDown(target, { key: "f", ctrlKey: true })).toBe(true);
      expect(target).toHaveFocus();
      expect(input).not.toHaveFocus();
    }
  });

  it("does not intercept unmodified or already handled keys", () => {
    const { input } = toolbar();
    fireEvent.keyDown(document, { key: "f" });
    const event = new KeyboardEvent("keydown", {
      key: "f",
      ctrlKey: true,
      cancelable: true,
    });
    event.preventDefault();
    document.dispatchEvent(event);
    expect(input).not.toHaveFocus();
  });
});

describe("toolbar menus", () => {
  const open = (name: string) =>
    fireEvent.pointerDown(screen.getByRole("button", { name }), {
      button: 0,
      ctrlKey: false,
    });

  it("creates files and folders from New", async () => {
    toolbar();
    open("fileManager.new");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "fileManager.newFile" }),
    );
    open("fileManager.new");
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "fileManager.newFolder" }),
    );
    expect(props.handleCreateNewFile).toHaveBeenCalledOnce();
    expect(props.handleCreateNewFolder).toHaveBeenCalledOnce();
  });

  it("sorts from More", async () => {
    toolbar();
    open("common.moreActions");
    fireEvent.click(
      await screen.findByRole("menuitemradio", {
        name: "fileManager.sortBySize",
      }),
    );
    expect(props.setSortBy).toHaveBeenCalledWith("size");
  });
});

describe("selection actions", () => {
  const file = { name: "a.txt", path: "/a.txt", type: "file" as const };

  it("shows copy when copy is supported", () => {
    render(<FileManagerToolbar {...props} selectedFiles={[file]} />);
    expect(screen.getByTitle("fileManager.copy")).toBeInTheDocument();
  });

  it("hides copy where it is not supported", () => {
    render(
      <FileManagerToolbar
        {...props}
        selectedFiles={[file]}
        handleCopyFiles={undefined}
      />,
    );
    expect(screen.queryByTitle("fileManager.copy")).not.toBeInTheDocument();
    expect(screen.getByTitle("fileManager.delete")).toBeInTheDocument();
  });
});

describe("FileManagerToolbar edit lock", () => {
  afterEach(cleanup);

  it("toggles the lock and blocks upload and new while locked", () => {
    const onToggleEditLock = vi.fn();
    render(
      <FileManagerToolbar
        {...props}
        editLocked
        onToggleEditLock={onToggleEditLock}
      />,
    );
    fireEvent.pointerDown(screen.getByLabelText("common.moreActions"), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(screen.getByText("fileManager.unlockChanges"));
    expect(onToggleEditLock).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "fileManager.upload" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "fileManager.new" }),
    ).toBeDisabled();
  });
});

describe("compact toolbar", () => {
  it("gives the path its own row and keeps New and Upload as icons", () => {
    const { container } = render(<FileManagerToolbar {...props} compact />);
    const path = screen.getByRole("group", { name: "fileManager.path" });
    const search = screen.getByPlaceholderText("fileManager.searchFiles");
    const rows = Array.from(container.children);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContainElement(search);
    expect(rows[1]).toContainElement(path);
    expect(
      screen.getByRole("button", { name: "fileManager.upload" }),
    ).not.toHaveTextContent("fileManager.upload");
    expect(
      screen.getByRole("button", { name: "fileManager.new" }),
    ).not.toHaveTextContent("fileManager.new");
    expect(
      screen.queryByRole("button", { name: "fileManager.toggleSidebar" }),
    ).toBeNull();
  });

  it("keeps the path in the main row with labelled buttons by default", () => {
    const { container } = render(<FileManagerToolbar {...props} />);
    expect(container.children).toHaveLength(1);
    expect(screen.getByText("fileManager.upload")).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  it("keeps the More menu beside the path instead of on a row of its own", () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      const { container } = render(<FileManagerToolbar {...props} />);
      const [tools, path] = Array.from(container.children) as HTMLElement[];
      const name = { name: "common.moreActions" };
      expect(within(tools).queryByRole("button", name)).toBeNull();
      expect(within(path).getByRole("button", name)).toBeInTheDocument();
      expect(
        within(path).getByRole("button", { name: "alice" }),
      ).toBeInTheDocument();
    } finally {
      window.innerWidth = width;
    }
  });
});

describe("path", () => {
  it("keeps the current folder in view when the bar gets narrower", () => {
    let resized = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      render(<FileManagerToolbar {...props} />);
      const strip = screen.getByRole("button", {
        name: "alice",
      }).parentElement!;
      Object.defineProperty(strip, "scrollWidth", { value: 300 });
      expect(strip.scrollLeft).toBe(0);
      resized();
      expect(strip.scrollLeft).toBe(300);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a narrow pane", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gives the path its own row, so the last buttons stay on screen", () => {
    // The path bar watches its own size too, so keep every callback.
    const callbacks: Array<() => void> = [];
    const measure = () => callbacks.forEach((callback) => callback());
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(run: () => void) {
          callbacks.push(run);
        }
        observe() {}
        disconnect() {}
      },
    );
    render(<FileManagerToolbar {...props} />);
    expect(screen.getAllByRole("toolbar")).toHaveLength(1);
    const row = screen.getByRole("toolbar");
    Object.defineProperty(row, "clientWidth", {
      value: 518,
      configurable: true,
    });
    act(() => measure());
    expect(screen.getAllByRole("toolbar")).toHaveLength(2);
    // A tab in the background measures nothing and keeps its shape.
    Object.defineProperty(row, "clientWidth", { value: 0 });
    act(() => measure());
    expect(screen.getAllByRole("toolbar")).toHaveLength(2);
  });
});
