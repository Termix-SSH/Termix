import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTreeFocus, type TreeRow } from "@/sidebar/tree/hooks/useTreeFocus";

const onMove = vi.fn();
const rowsFor = (open: boolean): TreeRow[] => [
  { key: "lab", depth: 0, open },
  ...(open
    ? [
        { key: "one", depth: 1 },
        { key: "two", depth: 1 },
      ]
    : []),
  { key: "last", depth: 0 },
];

function Tree() {
  const [open, setOpen] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const rows = rowsFor(open);
  const focus = useTreeFocus({
    rows,
    list,
    scrollTo: () => {},
    toggle: () => setOpen(!open),
    onMove,
  });
  return (
    <div
      ref={list}
      role="tree"
      onFocus={focus.onFocus}
      onKeyDown={focus.onKeyDown}
    >
      {rows.map((row, index) => (
        <div key={row.key} data-index={index}>
          <div role="treeitem" tabIndex={-1} aria-label={row.key}>
            <button>{`in ${row.key}`}</button>
          </div>
        </div>
      ))}
      <output>{focus.activeKey}</output>
    </div>
  );
}
const press = (key: string, more = {}) =>
  fireEvent.keyDown(document.activeElement!, { key, ...more });
const at = () => document.activeElement?.getAttribute("aria-label");

describe("arrow keys in the host tree", () => {
  beforeEach(() => {
    onMove.mockClear();
    document.documentElement.dir = "ltr";
    render(<Tree />);
    screen.getByRole("treeitem", { name: "lab" }).focus();
  });

  it("walks the rows and stops at both ends", () => {
    press("ArrowDown");
    expect(at()).toBe("one");
    expect(screen.getByRole("status").textContent).toBe("one");
    press("End");
    expect(at()).toBe("last");
    press("ArrowDown");
    expect(at()).toBe("last");
    press("Home");
    press("ArrowUp");
    expect(at()).toBe("lab");
  });

  it("goes in, out and folds with left and right", () => {
    press("ArrowRight");
    expect(at()).toBe("one");
    press("ArrowDown");
    press("ArrowLeft");
    expect(at()).toBe("lab");
    press("ArrowLeft");
    expect(screen.queryByRole("treeitem", { name: "one" })).toBeNull();
    press("ArrowRight");
    expect(screen.getByRole("treeitem", { name: "one" })).toBeTruthy();
    expect(at()).toBe("lab");
  });

  it("says when Shift is held and leaves other keys alone", () => {
    press("ArrowDown", { shiftKey: true });
    expect(onMove).toHaveBeenCalledWith(0, 1, true);
    press("ArrowDown", { altKey: true });
    expect(at()).toBe("one");
    const button = screen.getByText("in one");
    button.focus();
    press("ArrowDown");
    expect(document.activeElement).toBe(button);
  });
});
