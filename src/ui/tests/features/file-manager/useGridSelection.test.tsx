import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useGridSelection } from "@/features/file-manager/useGridSelection";

const files = Array.from({ length: 12 }, (_, i) => ({
  name: `f${i}`,
  path: `/d/f${i}`,
  type: "file",
})) as never[];

function makeGrid() {
  const grid = document.createElement("div");
  grid.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: 400,
      bottom: 400,
      width: 400,
      height: 400,
    }) as DOMRect;
  Object.defineProperty(grid, "clientWidth", { value: 400 });
  grid.scrollTop = 0;
  document.body.appendChild(grid);
  return grid;
}

function setup(over: Record<string, unknown> = {}, selected: unknown[] = []) {
  const grid = makeGrid();
  const onSelectionChange = vi.fn();
  const onFileOpen = vi.fn();
  const onFileIntent = vi.fn();
  const props = {
    files,
    selectedFiles: selected,
    onFileOpen,
    onFileIntent,
    onSelectionChange,
    viewMode: "grid",
    ...over,
  } as never;
  const layout = {
    gridRef: { current: grid },
    LIST_ROW_H: 30,
    CONTENT_PAD: 10,
    LIST_HEADER_H: 30,
    GRID_ROW_H: 100,
    gridRowCount: 3,
    GRID_GAP: 10,
    gridCols: 4,
    clickingFileRef: { current: false },
    selectedPaths: new Set((selected as { path: string }[]).map((f) => f.path)),
  } as never;
  const hook = renderHook(() => useGridSelection(props, layout));
  return { hook, grid, onSelectionChange, onFileOpen, onFileIntent };
}

function mouse(target: EventTarget, init: Record<string, unknown> = {}) {
  return {
    target,
    currentTarget: target,
    button: 0,
    clientX: 0,
    clientY: 0,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...init,
  } as never;
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("drag selection", () => {
  it("selects grid cells under the box", () => {
    const { hook, grid, onSelectionChange } = setup();
    act(() =>
      hook.result.current.handleMouseDown(
        mouse(grid, { clientX: 15, clientY: 15 }),
      ),
    );
    expect(hook.result.current.isSelecting).toBe(true);
    act(() =>
      hook.result.current.handleMouseMove(
        mouse(grid, { clientX: 150, clientY: 150 }),
      ),
    );
    expect(hook.result.current.selectionRect).toEqual({
      x: 15,
      y: 15,
      width: 135,
      height: 135,
    });
    const picked = onSelectionChange.mock.calls.at(-1)![0];
    expect(picked.length).toBeGreaterThan(1);
    act(() =>
      hook.result.current.handleMouseUp(
        mouse(grid, { clientX: 150, clientY: 150 }),
      ),
    );
    expect(hook.result.current.isSelecting).toBe(false);
    // A click right after a drag keeps the selection.
    act(() => hook.result.current.handleGridClick(mouse(grid)));
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
  });

  it("selects list rows from the scroll position", () => {
    const { hook, grid, onSelectionChange } = setup({
      viewMode: "list",
      createIntent: { kind: "file" },
      parentPath: "/",
      onNavigateUp: vi.fn(),
    });
    // With a create row the grid only blocks the drag.
    const down = mouse(grid, { clientX: 5, clientY: 5 });
    act(() => hook.result.current.handleMouseDown(down));
    expect(hook.result.current.isSelecting).toBe(false);
    const input = document.createElement("input");
    act(() => hook.result.current.handleMouseDown(mouse(input)));

    const plain = setup({ viewMode: "list" });
    act(() =>
      plain.hook.result.current.handleMouseDown(
        mouse(plain.grid, { clientX: 5, clientY: 45 }),
      ),
    );
    act(() =>
      plain.hook.result.current.handleMouseMove(
        mouse(plain.grid, { clientX: 50, clientY: 140 }),
      ),
    );
    expect(
      plain.onSelectionChange.mock.calls
        .at(-1)![0]
        .map((f: { name: string }) => f.name),
    ).toEqual(["f0", "f1", "f2", "f3"]);
    act(() =>
      plain.hook.result.current.handleMouseDown(
        mouse(plain.grid, { clientX: 5, clientY: 70 }),
      ),
    );
    act(() =>
      plain.hook.result.current.handleMouseMove(
        mouse(plain.grid, { clientX: 50, clientY: 70 }),
      ),
    );
    expect(plain.onSelectionChange).toHaveBeenLastCalledWith([]);
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it("uses the rendered items in other views", () => {
    const { hook, grid, onSelectionChange } = setup({ viewMode: "compact" });
    for (const [i, top] of [
      [0, 0],
      [1, 200],
    ] as const) {
      const el = document.createElement("div");
      el.dataset.filePath = `/d/f${i}`;
      el.getBoundingClientRect = () =>
        ({ left: 0, top, right: 100, bottom: top + 50 }) as DOMRect;
      grid.appendChild(el);
    }
    const nameless = document.createElement("div");
    nameless.setAttribute("data-file-path", "");
    nameless.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 10, bottom: 10 }) as DOMRect;
    grid.appendChild(nameless);
    act(() =>
      hook.result.current.handleMouseDown(
        mouse(grid, { clientX: 1, clientY: 1 }),
      ),
    );
    act(() =>
      hook.result.current.handleMouseMove(
        mouse(grid, { clientX: 90, clientY: 90 }),
      ),
    );
    expect(
      onSelectionChange.mock.calls
        .at(-1)![0]
        .map((f: { name: string }) => f.name),
    ).toEqual(["f0"]);
  });

  it("drops the drag finish timer on unmount", () => {
    vi.useFakeTimers();
    const { hook, grid } = setup();
    act(() =>
      hook.result.current.handleMouseDown(
        mouse(grid, { clientX: 10, clientY: 10 }),
      ),
    );
    act(() =>
      hook.result.current.handleMouseUp(
        mouse(grid, { clientX: 90, clientY: 90 }),
      ),
    );
    expect(vi.getTimerCount()).toBe(1);
    hook.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends a drag from anywhere on the page", () => {
    vi.useFakeTimers();
    const { hook, grid, onSelectionChange } = setup();
    act(() =>
      hook.result.current.handleMouseDown(
        mouse(grid, { clientX: 10, clientY: 10 }),
      ),
    );
    act(() => {
      document.dispatchEvent(
        new MouseEvent("mousemove", { clientX: 60, clientY: 70 }),
      );
    });
    expect(hook.result.current.selectionRect).toEqual({
      x: 10,
      y: 10,
      width: 50,
      height: 60,
    });
    act(() => {
      document.dispatchEvent(new MouseEvent("mouseup"));
    });
    expect(hook.result.current.isSelecting).toBe(false);
    act(() => hook.result.current.handleGridClick(mouse(grid)));
    expect(onSelectionChange).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(60));
    act(() => hook.result.current.handleGridClick(mouse(grid)));
    expect(onSelectionChange).toHaveBeenCalledWith([]);
  });

  it("treats a tiny drag as a click", () => {
    const { hook, grid, onSelectionChange } = setup();
    act(() =>
      hook.result.current.handleMouseDown(
        mouse(grid, { clientX: 10, clientY: 10 }),
      ),
    );
    act(() =>
      hook.result.current.handleMouseUp(
        mouse(grid, { clientX: 12, clientY: 11 }),
      ),
    );
    act(() => hook.result.current.handleGridClick(mouse(grid)));
    expect(onSelectionChange).toHaveBeenCalledWith([]);
    // Not on the grid itself, or not the main button.
    act(() => hook.result.current.handleMouseDown(mouse(grid, { button: 2 })));
    act(() => hook.result.current.handleMouseUp(mouse(grid)));
    act(() => hook.result.current.handleMouseMove(mouse(grid)));
    expect(hook.result.current.isSelecting).toBe(false);
  });
});

describe("clicks", () => {
  it("selects one, toggles with ctrl, ranges with shift and opens on double click", () => {
    const first = files[1] as { path: string };
    const { hook, grid, onSelectionChange, onFileOpen, onFileIntent } = setup(
      {},
      [first],
    );
    const focus = vi.spyOn(grid, "focus");
    act(() =>
      hook.result.current.handleFileClick(files[4], mouse(grid, { detail: 1 })),
    );
    expect(onSelectionChange).toHaveBeenLastCalledWith([files[4]]);
    expect(onFileIntent).toHaveBeenCalledWith(files[4]);
    expect(focus).toHaveBeenCalled();
    act(() =>
      hook.result.current.handleFileClick(
        files[4],
        mouse(grid, { detail: 1, ctrlKey: true }),
      ),
    );
    expect(onSelectionChange).toHaveBeenLastCalledWith([first, files[4]]);
    act(() =>
      hook.result.current.handleFileClick(
        files[1],
        mouse(grid, { detail: 1, metaKey: true }),
      ),
    );
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
    act(() =>
      hook.result.current.handleFileClick(
        files[3],
        mouse(grid, { detail: 1, shiftKey: true }),
      ),
    );
    expect(onSelectionChange).toHaveBeenLastCalledWith(files.slice(1, 4));
    const calls = onSelectionChange.mock.calls.length;
    act(() =>
      hook.result.current.handleFileClick(
        { path: "/missing" } as never,
        mouse(grid, { detail: 1, shiftKey: true }),
      ),
    );
    expect(onSelectionChange).toHaveBeenCalledTimes(calls);
    act(() =>
      hook.result.current.handleFileClick(files[2], mouse(grid, { detail: 2 })),
    );
    expect(onFileOpen).toHaveBeenCalledWith(files[2]);
  });

  it("leaves focus alone while creating", () => {
    const { hook, grid } = setup({ createIntent: { kind: "folder" } });
    const focus = vi.spyOn(grid, "focus");
    act(() =>
      hook.result.current.handleFileClick(files[0], mouse(grid, { detail: 1 })),
    );
    act(() => hook.result.current.handleGridClick(mouse(document.body)));
    expect(focus).not.toHaveBeenCalled();
  });
});

describe("touch hold", () => {
  function pointer(path: string | null, init: Record<string, unknown> = {}) {
    const el = document.createElement("div");
    if (path) el.dataset.filePath = path;
    return {
      target: el,
      pointerType: "touch",
      clientX: 0,
      clientY: 0,
      ...init,
    } as never;
  }

  it("selects after a hold and swallows the click and menu", () => {
    vi.useFakeTimers();
    const { hook, grid, onSelectionChange } = setup();
    const ts = () => hook.result.current.touchSelection;
    act(() => ts().onPointerDown(pointer("/d/f2")));
    act(() => vi.advanceTimersByTime(500));
    expect(onSelectionChange).toHaveBeenLastCalledWith([files[2]]);
    const menu = mouse(grid);
    ts().onContextMenuCapture(menu);
    expect(
      (menu as { preventDefault: ReturnType<typeof vi.fn> }).preventDefault,
    ).toHaveBeenCalled();
    act(() =>
      hook.result.current.handleFileClick(files[2], mouse(grid, { detail: 1 })),
    );
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    ts().onPointerUp();
    ts().onPointerCancel();
  });

  it("drops a held selection that was already selected", () => {
    vi.useFakeTimers();
    const sel = files[2] as { path: string };
    const { hook, onSelectionChange } = setup({}, [sel]);
    act(() =>
      hook.result.current.touchSelection.onPointerDown(pointer("/d/f2")),
    );
    act(() => vi.advanceTimersByTime(500));
    expect(onSelectionChange).toHaveBeenLastCalledWith([]);
  });

  it("cancels the hold on a move, a mouse or a missing file", () => {
    vi.useFakeTimers();
    const { hook, grid, onSelectionChange } = setup();
    const ts = () => hook.result.current.touchSelection;
    act(() => ts().onPointerDown(pointer("/d/f2")));
    ts().onPointerMove(pointer(null, { clientX: 3, clientY: 3 }));
    ts().onPointerMove(pointer(null, { clientX: 30, clientY: 30 }));
    act(() => vi.advanceTimersByTime(500));
    act(() => ts().onPointerDown(pointer("/d/f2", { pointerType: "mouse" })));
    act(() => ts().onPointerDown(pointer("/nope")));
    act(() => vi.advanceTimersByTime(500));
    expect(onSelectionChange).not.toHaveBeenCalled();
    const menu = mouse(grid);
    ts().onContextMenuCapture(menu);
    expect(
      (menu as { preventDefault: ReturnType<typeof vi.fn> }).preventDefault,
    ).not.toHaveBeenCalled();
  });
});
