import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Table } from "@/components/table";
import { Card } from "@/components/card";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
  // The app's Normal size; jsdom starts at 16px.
  document.documentElement.style.fontSize = "14px";
});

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

it("counts the row menu column in the table's smallest width", () => {
  const wide = [
    { id: "name", header: "Name", cell: keyOf, width: 200 },
    { id: "go", header: "", cell: keyOf, minWidth: 72 },
  ];
  const { rerender } = render(<Table {...props} columns={wide} />);
  expect(screen.getByRole("table").style.minWidth).toBe("272px");
  rerender(
    <Table
      {...props}
      columns={wide}
      rowActions={() => [{ id: "x", label: "X", onSelect: () => {} }]}
    />,
  );
  expect(screen.getByRole("table").style.minWidth).toBe(
    "calc(272px + 1 * max(var(--spacing-action-row), var(--spacing-touch)))",
  );
});

it("counts a narrow last column at its own width", () => {
  const narrow = [
    { id: "name", header: "Name", cell: keyOf, width: 200 },
    { id: "go", header: "", cell: keyOf, width: 72 },
  ];
  render(<Table {...props} columns={narrow} />);
  expect(screen.getByRole("table").style.minWidth).toBe("272px");
});

it("names an empty header for screen readers", () => {
  const wide = [
    { id: "name", header: "Name", cell: keyOf },
    { id: "go", header: "", cell: keyOf },
  ];
  render(<Table {...props} columns={wide} />);
  const headers = screen.getAllByRole("columnheader");
  expect(headers.map((header) => header.textContent)).toEqual([
    "Name",
    "common.actions",
  ]);
  expect(headers[1].querySelector(".sr-only")).not.toBeNull();
});

it("keeps every row at one height, whatever a cell holds", () => {
  const tall = [
    {
      id: "name",
      header: "Name",
      cell: (row: string) => (
        <div>
          <div>{row}</div>
          <div>second line</div>
        </div>
      ),
    },
  ];
  render(<Table {...props} columns={tall} />);
  for (const cell of screen.getAllByRole("cell")) {
    const box = cell.firstElementChild as HTMLElement;
    expect(box.className).toContain("h-row");
    expect(box.className).toContain("overflow-hidden");
    expect(box.className).toContain("items-center");
  }
});

it("draws a line under the last row and above every folder after the first", () => {
  render(<Table {...props} groupBy={(row) => row[0]} />);
  const bodies = screen.getAllByRole("row").slice(1);
  const last = bodies[bodies.length - 1];
  for (const cell of last.querySelectorAll("td"))
    expect(cell.className).toContain("line-b");
  const folders = screen.getAllByRole("rowheader");
  expect(folders.map((f) => f.textContent)).toEqual(["a1", "b2"]);
  expect(folders[0].className).not.toContain("line-t");
  expect(folders[1].className).toContain("line-t");
  expect(folders[1].className).toContain("line-b");
});

it("selects a whole folder from its checkbox", () => {
  const change = vi.fn();
  const { rerender } = render(
    <Table
      {...props}
      groupBy={(row) => row[0]}
      selected={new Set()}
      onSelectedChange={change}
    />,
  );
  // Folders sort by name: a first, then b.
  const boxes = screen.getAllByRole("checkbox", { name: "common.selectGroup" });
  fireEvent.click(boxes[0]);
  expect([...change.mock.calls[0][0]]).toEqual(["a1"]);
  fireEvent.click(boxes[1]);
  expect([...change.mock.calls[1][0]].sort()).toEqual(["b1", "b2"]);
  rerender(
    <Table
      {...props}
      groupBy={(row) => row[0]}
      selected={new Set(["b1", "b2"])}
      onSelectedChange={change}
    />,
  );
  fireEvent.click(
    screen.getAllByRole("checkbox", { name: "common.selectGroup" })[1],
  );
  expect([...change.mock.calls[2][0]]).toEqual([]);
});

it("shows a visible line between resizable column heads", () => {
  const two = [
    { id: "name", header: "Name", cell: keyOf },
    { id: "other", header: "Other", cell: keyOf },
  ];
  render(<Table {...props} columns={two} />);
  const handle = document.querySelector("[data-slot=column-resize]");
  expect(handle?.querySelector(".line-s")).not.toBeNull();
});

it("changes a column width from the head's menu", async () => {
  const two = [
    { id: "name", header: "Name", cell: keyOf, width: 200 },
    { id: "other", header: "Other", cell: keyOf },
  ];
  render(<Table {...props} columns={two} />);
  const head = screen.getByRole("columnheader", { name: "Name" });
  fireEvent.contextMenu(head);
  fireEvent.click(await screen.findByText("common.columnWider"));
  expect(document.querySelector("col")?.style.width).toBe("250px");
});

it("grows starting widths with the interface size", () => {
  const columns = [
    { id: "cpu", header: "CPU", cell: keyOf, width: 70 },
    { id: "name", header: "Name", cell: keyOf, width: 140 },
  ];
  document.documentElement.style.fontSize = "20px";
  render(<Table rows={["a"]} columns={columns} rowKey={keyOf} label="Hosts" />);
  expect(document.querySelector("col")?.style.width).toBe("100px");
  expect(document.querySelector("table")?.style.minWidth).toBe("300px");
});

it("keeps the given order when presorted and still reports header clicks", () => {
  const changed = vi.fn();
  render(
    <Table
      {...props}
      presorted
      sort={{ column: "name", direction: "asc" }}
      onSortChange={changed}
    />,
  );
  expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual(
    rows,
  );
  fireEvent.click(screen.getByRole("button", { name: /Name/ }));
  expect(changed).toHaveBeenCalled();
});

it("gives cut cells a tooltip with the full text", () => {
  render(
    <Table
      {...props}
      columns={[
        ...columns,
        {
          id: "path",
          header: "Path",
          cell: () => <b>short</b>,
          title: (row: string) => `/very/long/${row}`,
        },
      ]}
    />,
  );
  expect(screen.getByText("b2").getAttribute("title")).toBe("b2");
  expect(
    screen.getAllByText("short")[0].parentElement!.getAttribute("title"),
  ).toBe("/very/long/b2");
});

it("takes the card color and leaves the last line to the card", () => {
  render(
    <Card title="Ports">
      <Table {...props} />
    </Card>,
  );
  const table = document.querySelector("[data-slot=table]")!;
  expect(table.className).toContain("bg-frame");
  expect(table.className).not.toContain("bg-content");
  const last = screen.getAllByRole("cell").at(-1)!;
  expect(last.className).not.toContain("line-b");
});

it("puts groups in the order asked for, with a hint after the name", () => {
  render(
    <Table
      {...props}
      groupBy={(row) => row[0]}
      groupOrder={["b", "a"]}
      groupHint={(group) => (group === "b" ? "b hosts" : undefined)}
    />,
  );
  expect(screen.getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
    "b2",
    "b1",
    "a1",
  ]);
  expect(screen.getByText("b hosts")).toBeTruthy();
});

it("gives the spare width to the column marked fill", () => {
  const two = [
    { id: "name", header: "Name", cell: keyOf, fill: true },
    { id: "go", header: "Go", cell: keyOf, width: 90 },
  ];
  const { container } = render(<Table {...props} columns={two} />);
  const cols = container.querySelectorAll<HTMLElement>("col");
  expect(cols[0].style.width).toBe("");
  expect(cols[1].style.width).not.toBe("");
});

const actions = (row: string) => [
  ...(row === "a1" ? [] : [{ id: "open", label: "Open", onSelect: vi.fn() }]),
  { id: "delete", label: "Delete", danger: true, onSelect: () => {} },
];

function tableWidth(width: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  return vi
    .spyOn(HTMLElement.prototype, "clientWidth", "get")
    .mockReturnValue(width);
}

it("shows row actions as buttons in their own slots when there is room", () => {
  const spy = tableWidth(900);
  const open = vi.fn();
  const remove = vi.fn();
  render(
    <Table
      {...props}
      openOnClick
      onRowOpen={open}
      rowButtons={["open", "delete"]}
      rowActions={(row) =>
        actions(row).map((action) =>
          action.id === "delete" ? { ...action, onSelect: remove } : action,
        )
      }
    />,
  );
  expect(
    screen.queryByRole("button", { name: "common.moreActions" }),
  ).toBeNull();
  const full = screen.getByRole("row", { name: /b1/ });
  const short = screen.getByRole("row", { name: /a1/ });
  const slots = (row: HTMLElement) =>
    row.querySelector("td:last-child > div")!.children;
  expect(slots(full)).toHaveLength(2);
  expect(slots(short)).toHaveLength(2);
  expect(slots(short)[0].getAttribute("aria-hidden")).toBe("true");
  fireEvent.click(within(full).getByRole("button", { name: "Delete" }));
  fireEvent.doubleClick(within(full).getByRole("button", { name: "Delete" }));
  expect(remove).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  spy.mockRestore();
});

it("keeps the menu, with the same actions, in a narrow table", async () => {
  const spy = tableWidth(150);
  render(
    <Table {...props} rowButtons={["open", "delete"]} rowActions={actions} />,
  );
  expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  const row = screen.getByRole("row", { name: /b1/ });
  fireEvent.keyDown(
    within(row).getByRole("button", { name: "common.moreActions" }),
    { key: "Enter" },
  );
  expect(
    (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
  ).toEqual(["Open", "Delete"]);
  spy.mockRestore();
});

it("keeps the menu for a row with an action that has no slot", () => {
  const spy = tableWidth(900);
  render(<Table {...props} rowButtons={["delete"]} rowActions={actions} />);
  const full = screen.getByRole("row", { name: /b1/ });
  expect(
    within(full).getByRole("button", { name: "common.moreActions" }),
  ).toBeTruthy();
  spy.mockRestore();
});

it("tints only the unread rows", () => {
  render(<Table {...props} rowUnread={(row) => row === "a1"} />);
  expect(screen.getByRole("row", { name: "a1" }).className).toContain(
    "bg-unread",
  );
  expect(screen.getByRole("row", { name: "b1" }).className).not.toContain(
    "bg-unread",
  );
});

const list = ["a", "b", "c", "d"];

function selectable(rows: string[], onChange: (next: Set<string>) => void) {
  return (
    <Table
      {...props}
      rows={rows}
      selected={new Set<string>()}
      onSelectedChange={onChange}
    />
  );
}

const tabStops = () =>
  screen
    .getAllByRole("row")
    .filter((row) => row.getAttribute("tabindex") === "0");

it("keeps a row to Tab to after the focused one is filtered away", () => {
  const { rerender } = render(<Table {...props} rows={list} />);
  fireEvent.focus(screen.getByRole("row", { name: "d" }));
  rerender(<Table {...props} rows={["a", "b"]} />);
  expect(tabStops().map((row) => row.textContent)).toEqual(["a"]);
});

it("does not select a row past the end with Shift and an arrow", () => {
  const change = vi.fn();
  render(selectable(list, change));
  fireEvent.keyDown(screen.getByText("d").closest("tr")!, {
    key: "ArrowDown",
    shiftKey: true,
  });
  expect(change).not.toHaveBeenCalledWith(new Set([undefined]));
  for (const [next] of change.mock.calls)
    expect([...next].every((key) => list.includes(key as string))).toBe(true);
});

it("selects from the row it started on with Shift and an arrow", () => {
  const change = vi.fn();
  render(selectable(list, change));
  fireEvent.keyDown(screen.getByText("b").closest("tr")!, {
    key: "ArrowDown",
    shiftKey: true,
  });
  expect(change).toHaveBeenLastCalledWith(new Set(["b", "c"]));
});

it("keeps the range start on its row when the list is filtered", () => {
  const change = vi.fn();
  const { rerender } = render(selectable(list, change));
  fireEvent.click(screen.getByText("c"));
  rerender(selectable(["b", "c", "d"], change));
  fireEvent.click(screen.getByText("d"), { shiftKey: true });
  expect(change).toHaveBeenLastCalledWith(new Set(["c", "d"]));
});

it("keeps the buttons of a row in view in a table wider than its place", () => {
  const name = { id: "name", header: "Name", cell: keyOf };
  const own = { id: "go", header: "", cell: () => "go" };
  const pinned = () =>
    screen
      .getAllByRole("cell")
      .filter((cell) => cell.className.includes("sticky"))
      .map((cell) => cell.textContent);
  const { rerender } = render(<Table {...props} columns={[name, own]} />);
  expect(pinned()).toEqual(["go", "go", "go"]);
  rerender(
    <Table
      {...props}
      columns={[name]}
      rowActions={() => [{ id: "x", label: "X", onSelect: () => {} }]}
    />,
  );
  expect(pinned()).toHaveLength(3);
  rerender(<Table {...props} columns={[name]} />);
  expect(pinned()).toEqual([]);
});
