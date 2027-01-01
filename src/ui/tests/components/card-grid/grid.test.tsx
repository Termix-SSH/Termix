import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState } from "react";
import "@testing-library/jest-dom/vitest";
import { GridCanvas as TileGrid } from "../../../components/card-grid/grid";
import { Card } from "../../../components/card";
import type { TileSlot } from "../../../components/card-grid/layout";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

// 1212px wide grid: one column is (1212 + 12) / 12 = 102px.
let gridWidth = 1212;
const PITCH = 102;
const original = HTMLElement.prototype.getBoundingClientRect;

beforeAll(() => {
  document.documentElement.style.fontSize = "14px";
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
      }
    },
  );
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.dataset.tgCard) return { height: 200, width: 0 } as DOMRect;
    return {
      left: 0,
      top: 0,
      width: gridWidth,
      height: 0,
      right: gridWidth,
      bottom: 0,
    } as DOMRect;
  };
});
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = original;
  document.documentElement.style.removeProperty("font-size");
  vi.unstubAllGlobals();
});
beforeEach(() => {
  gridWidth = 1212;
});
afterEach(cleanup);

const three: TileSlot[] = [
  { id: "cpu", x: 0, y: 0, w: 4, h: null },
  { id: "memory", x: 4, y: 0, w: 4, h: null },
  { id: "disk", x: 8, y: 0, w: 4, h: null },
];

function mount(layout = three, editMode = true) {
  const changed = vi.fn();
  function Harness() {
    const [value, setValue] = useState(layout);
    return (
      <TileGrid
        slots={value}
        gap={12}
        minHeight={80}
        editMode={editMode}
        tileLabel={(id) => id}
        onChange={(next) => {
          changed(next);
          setValue(next);
        }}
        renderTile={(id) => <div data-testid={`body-${id}`}>{id}</div>}
      />
    );
  }
  return { ...render(<Harness />), changed };
}

const tile = (id: string) =>
  document.querySelector<HTMLElement>(`[data-tg-tile="${id}"]`)!;
// jsdom 31 drops a zero y, so "translate(4px, 0px)" reads "translate(4px)".
const position = (element: HTMLElement) => {
  const match = /translate\((-?[\d.]+)px(?:, (-?[\d.]+)px)?\)/.exec(
    element.style.transform,
  )!;
  return { x: Number(match[1]), y: Number(match[2] ?? 0) };
};
const pointer = (
  target: Element | Window,
  type: "pointerDown" | "pointerMove" | "pointerUp",
  x: number,
  y: number,
) =>
  fireEvent[type](target, { clientX: x, clientY: y, button: 0, pointerId: 1 });
const slot = (slots: TileSlot[], id: string) => slots.find((s) => s.id === id)!;

describe("TileGrid", () => {
  it("places tiles on the 12 column grid", () => {
    mount();
    expect(position(tile("cpu"))).toEqual({ x: 0, y: 0 });
    expect(position(tile("memory"))).toEqual({ x: 4 * PITCH, y: 0 });
    expect(position(tile("disk"))).toEqual({ x: 8 * PITCH, y: 0 });
    expect(tile("cpu").style.width).toBe(`${4 * PITCH - 12}px`);
  });

  it("drops a dragged card exactly where the preview showed it", () => {
    const { changed } = mount();
    pointer(screen.getByTestId("body-cpu"), "pointerDown", 10, 10);
    pointer(window, "pointerMove", 10 + 4 * PITCH, 300);
    const ghost = document.querySelector<HTMLElement>(
      "[data-tg-drop-preview]",
    )!;
    const previewed = position(ghost);
    expect(previewed).toEqual({ x: 4 * PITCH, y: 212 });
    expect(position(tile("memory"))).toEqual({ x: 4 * PITCH, y: 0 });
    expect(position(tile("disk"))).toEqual({ x: 8 * PITCH, y: 0 });
    pointer(window, "pointerUp", 10 + 4 * PITCH, 300);
    const next = changed.mock.calls[0][0] as TileSlot[];
    expect(slot(next, "cpu")).toMatchObject({ x: 4, y: 212 });
    expect(position(tile("cpu"))).toEqual(previewed);
    expect(slot(next, "memory")).toMatchObject({ x: 4, y: 0 });
    expect(slot(next, "disk")).toMatchObject({ x: 8, y: 0 });
  });

  it("moves a card into another column without touching the rest", () => {
    const layout: TileSlot[] = [
      { id: "cpu", x: 0, y: 0, w: 4, h: null },
      { id: "memory", x: 4, y: 0, w: 4, h: null },
    ];
    const { changed } = mount(layout);
    pointer(screen.getByTestId("body-cpu"), "pointerDown", 10, 10);
    pointer(window, "pointerMove", 10 + 8 * PITCH, 10);
    pointer(window, "pointerUp", 10 + 8 * PITCH, 10);
    const next = changed.mock.calls[0][0] as TileSlot[];
    expect(slot(next, "cpu")).toMatchObject({ x: 8, y: 0 });
    expect(slot(next, "memory")).toMatchObject({ x: 4, y: 0 });
  });

  it("does nothing on a click without movement", () => {
    const { changed } = mount();
    pointer(screen.getByTestId("body-cpu"), "pointerDown", 10, 10);
    pointer(window, "pointerMove", 12, 11);
    pointer(window, "pointerUp", 12, 11);
    expect(changed).not.toHaveBeenCalled();
  });

  it("only pushes the overlapping card when a card gets wider", () => {
    const { changed } = mount();
    const edge = tile("cpu").querySelector(".tg-edge-right")!;
    pointer(edge, "pointerDown", 400, 100);
    pointer(window, "pointerMove", 400 + 2 * PITCH, 100);
    expect(tile("cpu").dataset.active).toBe("resize");
    pointer(window, "pointerUp", 400 + 2 * PITCH, 100);
    const next = changed.mock.calls[0][0] as TileSlot[];
    expect(slot(next, "cpu")).toMatchObject({ x: 0, y: 0, w: 6 });
    expect(slot(next, "memory")).toMatchObject({ x: 4, y: 212 });
    expect(slot(next, "disk")).toMatchObject({ x: 8, y: 0, w: 4 });
  });

  it("resizes from the left edge keeping the right side in place", () => {
    const { changed } = mount();
    const edge = tile("disk").querySelector(".tg-edge-left")!;
    pointer(edge, "pointerDown", 8 * PITCH, 100);
    pointer(window, "pointerMove", 8 * PITCH + 2 * PITCH, 100);
    pointer(window, "pointerUp", 8 * PITCH + 2 * PITCH, 100);
    const next = changed.mock.calls[0][0] as TileSlot[];
    expect(slot(next, "disk")).toMatchObject({ x: 10, w: 2 });
  });

  it("pins the height and snaps to a neighbour's bottom", () => {
    const layout: TileSlot[] = [
      { id: "cpu", x: 0, y: 0, w: 4, h: null },
      { id: "memory", x: 4, y: 0, w: 4, h: 300 },
    ];
    const { changed } = mount(layout);
    const edge = tile("memory").querySelector(".tg-edge-bottom")!;
    pointer(edge, "pointerDown", 500, 300);
    pointer(window, "pointerMove", 500, 196);
    pointer(window, "pointerUp", 500, 196);
    const next = changed.mock.calls[0][0] as TileSlot[];
    expect(slot(next, "memory").h).toBe(200);
  });

  it("cancels on Escape without saving", () => {
    const { changed } = mount();
    pointer(screen.getByTestId("body-cpu"), "pointerDown", 10, 10);
    pointer(window, "pointerMove", 10, 300);
    fireEvent.keyDown(window, { key: "Escape" });
    pointer(window, "pointerUp", 10, 300);
    expect(changed).not.toHaveBeenCalled();
    expect(document.querySelector("[data-tg-drop-preview]")).toBeNull();
    expect(position(tile("cpu"))).toEqual({ x: 0, y: 0 });
  });

  it("resizes and moves with the keyboard", () => {
    const { changed } = mount();
    const width = tile("disk").querySelector('[aria-orientation="vertical"]')!;
    fireEvent.keyDown(width, { key: "ArrowLeft" });
    expect(slot(changed.mock.calls[0][0], "disk").w).toBe(3);
    const grip = tile("cpu").querySelector("[data-tg-grip]")!;
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(slot(changed.mock.calls[1][0], "cpu").x).toBe(1);
    expect(slot(changed.mock.calls[1][0], "memory")).toMatchObject({ y: 212 });
  });

  it("moves and sizes from the menu a click on the grip opens", async () => {
    const { changed } = mount();
    const grip = tile("cpu").querySelector("[data-tg-grip]")!;
    fireEvent.click(grip, { detail: 0 });
    fireEvent.click(await screen.findByText("tileGrid.moveRight"));
    expect(slot(changed.mock.calls[0][0], "cpu").x).toBe(1);
    fireEvent.click(grip, { detail: 0 });
    fireEvent.click(await screen.findByText("tileGrid.narrower"));
    expect(slot(changed.mock.calls[1][0], "cpu").w).toBe(3);
  });

  it("opens no menu at the end of a drag", () => {
    mount();
    const grip = tile("cpu").querySelector("[data-tg-grip]")!;
    pointer(grip, "pointerDown", 10, 10);
    pointer(window, "pointerUp", 80, 10);
    fireEvent.click(grip, { detail: 1, clientX: 80, clientY: 10 });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("removes tiles", () => {
    const { changed } = mount();
    fireEvent.click(screen.getAllByLabelText("tileGrid.remove")[0]);
    expect(changed.mock.calls[0][0]).toHaveLength(2);
  });

  it("leaves a gap between cards and draws no lines of its own", () => {
    render(
      <TileGrid
        slots={[
          { id: "cpu", x: 0, y: 0, w: 4, h: 100 },
          { id: "memory", x: 4, y: 0, w: 4, h: 300 },
          { id: "disk", x: 0, y: 100, w: 4, h: 50 },
        ]}
        editMode={false}
        tileLabel={(id) => id}
        onChange={() => {}}
        renderTile={(id) => <div>{id}</div>}
      />,
    );
    expect(position(tile("memory")).x).toBe(4 * PITCH);
    expect(parseFloat(tile("cpu").style.width)).toBe(4 * PITCH - 12);
    // The card under cpu starts one gap below it.
    expect(position(tile("disk")).y).toBe(100 + 12);
    expect(document.querySelector("[data-tg-line]")).toBeNull();
  });

  it("shows card actions only outside layout editing", () => {
    const grid = (editMode: boolean) => (
      <TileGrid
        slots={three}
        editMode={editMode}
        tileLabel={(id) => id}
        onChange={() => {}}
        renderTile={(id) => (
          <Card title={id} actions={<button>Filter {id}</button>} />
        )}
      />
    );
    const view = render(grid(true));
    expect(screen.getByText("Filter cpu")).not.toBeVisible();
    view.rerender(grid(false));
    expect(screen.getByText("Filter cpu")).toBeVisible();
  });

  it("keeps the card's own box while it is resized", () => {
    render(
      <TileGrid
        slots={[{ id: "cpu", x: 0, y: 0, w: 4, h: 200 }]}
        editMode
        tileLabel={(id) => id}
        onChange={() => {}}
        renderTile={() => (
          <Card title="CPU" className="h-full">
            x
          </Card>
        )}
      />,
    );
    const handle = screen.getAllByRole("separator")[0];
    pointer(handle, "pointerDown", 4 * PITCH, 100);
    pointer(window, "pointerMove", 4 * PITCH + 37, 100);
    // The tile follows the pointer to the px, and its box goes with it.
    expect(parseFloat(tile("cpu").style.width)).toBe(4 * PITCH - 12 + 37);
    const box = tile("cpu").querySelector<HTMLElement>("[data-slot=card]")!;
    expect(box.className).toContain("rounded-card");
    expect(box.className).toContain("line-box");
    pointer(window, "pointerUp", 4 * PITCH + 37, 100);
  });

  it("stacks cards with no edit controls on narrow screens", () => {
    gridWidth = 500;
    mount();
    expect(document.querySelector("[data-tg-tile]")).toBeNull();
    expect(screen.getByTestId("body-disk")).toBeInTheDocument();
    expect(screen.queryAllByRole("separator")).toHaveLength(0);
  });

  it("keeps a set tile height when stacked", () => {
    gridWidth = 500;
    render(
      <TileGrid
        slots={[{ id: "a", x: 0, y: 0, w: 6, h: 20 }]}
        renderTile={() => <div data-testid="part" />}
        tileLabel={(id) => id}
        editMode={false}
        onChange={() => {}}
      />,
    );
    const tile = screen
      .getByTestId("part")
      .closest<HTMLElement>("[data-tg-stacked]")!;
    expect(tile.style.height).not.toBe("");
    // Without this a long card grows past its height, onto the next one.
    const card = tile.querySelector<HTMLElement>("[data-tg-card]")!;
    expect(card.className).toContain("min-h-0");
  });

  it("lets a grow tile fit its content when stacked", () => {
    gridWidth = 500;
    render(
      <TileGrid
        slots={[{ id: "a", x: 0, y: 0, w: 6, h: 20, grow: true }]}
        renderTile={() => <div data-testid="part" />}
        tileLabel={(id) => id}
        editMode={false}
        onChange={() => {}}
      />,
    );
    const tile = screen
      .getByTestId("part")
      .closest<HTMLElement>("[data-tg-stacked]")!;
    expect(tile.style.height).toBe("");
    expect(tile.style.minHeight).not.toBe("");
  });

  it("gives small cards half a row on middle widths outside edit mode", () => {
    gridWidth = 900;
    const pitch = (900 + 12) / 12;
    mount(three, false);
    expect(position(tile("cpu"))).toEqual({ x: 0, y: 0 });
    expect(position(tile("memory"))).toEqual({ x: 6 * pitch, y: 0 });
    expect(tile("cpu").style.width).toBe(`${6 * pitch - 12}px`);
    expect(position(tile("disk")).x).toBe(0);
    expect(position(tile("disk")).y).toBeGreaterThan(0);
    expect(tile("disk").style.width).toBe(`${12 * pitch - 12}px`);
  });

  it("keeps the saved columns on middle widths while editing", () => {
    gridWidth = 900;
    const pitch = (900 + 12) / 12;
    mount(three, true);
    expect(position(tile("memory"))).toEqual({ x: 4 * pitch, y: 0 });
  });

  it("goes back to the grid when it gets wide again after stacking", () => {
    gridWidth = 500;
    mount();
    expect(document.querySelector("[data-tg-tile]")).toBeNull();
    gridWidth = 1212;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(document.querySelector("[data-tg-tile]")).not.toBeNull();
  });

  it("keeps cards mounted across the stack breakpoint", () => {
    let mounts = 0;
    function Part() {
      useState(() => mounts++);
      return <div />;
    }
    render(
      <TileGrid
        slots={three}
        renderTile={() => <Part />}
        tileLabel={(id) => id}
        editMode={false}
        onChange={() => {}}
      />,
    );
    for (const width of [500, 1212, 500]) {
      gridWidth = width;
      act(() => {
        window.dispatchEvent(new Event("resize"));
      });
    }
    expect(mounts).toBe(3);
  });

  it("keeps its layout while its page is hidden", () => {
    mount();
    HTMLElement.prototype.checkVisibility = () => false;
    gridWidth = 500;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    delete (HTMLElement.prototype as Partial<HTMLElement>).checkVisibility;
    expect(document.querySelector("[data-tg-tile]")).not.toBeNull();
  });

  it("shows no edit controls outside edit mode", () => {
    mount(three, false);
    expect(screen.queryAllByRole("separator")).toHaveLength(0);
    pointer(screen.getByTestId("body-cpu"), "pointerDown", 10, 10);
    expect(document.querySelector("[data-active]")).toBeNull();
  });
});
