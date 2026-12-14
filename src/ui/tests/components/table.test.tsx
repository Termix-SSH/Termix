import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Table } from "@/components/table";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const rows = ["b2", "a1", "b1"];
const keyOf = (value: string) => value;
const columns = [{ id: "name", header: "Name", cell: keyOf, sortValue: keyOf }];
const props = { rows, columns, rowKey: keyOf, label: "Hosts" };

it("keeps folders together when sorting and opens the displayed host", () => {
  const open = vi.fn();
  render(<Table {...props} groupBy={(row) => row[0]} onRowOpen={open} />);
  fireEvent.click(screen.getByRole("button", { name: "Name" }));
  expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
    "a1",
    "b1",
    "b2",
  ]);
  fireEvent.keyDown(screen.getByRole("row", { name: "b1" }), { key: "Enter" });
  expect(open).toHaveBeenCalledWith("b1");
});

it("reports only rows that intersect the scrolling viewport", () => {
  let changed!: (entries: Partial<IntersectionObserverEntry>[]) => void;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof changed) {
        changed = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const report = vi.fn();
  const { unmount } = render(<Table {...props} onVisibleRowsChange={report} />);
  const target = screen.getByRole("row", { name: "b2" });
  changed([{ target, isIntersecting: true, intersectionRatio: 1 }]);
  expect(report).toHaveBeenLastCalledWith(["b2"]);
  changed([{ target, isIntersecting: false, intersectionRatio: 0 }]);
  expect(report).toHaveBeenLastCalledWith([]);
  unmount();
  expect(disconnect).toHaveBeenCalled();
});
