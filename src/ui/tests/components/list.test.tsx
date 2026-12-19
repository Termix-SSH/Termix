import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { List, ListGroup, ListRow, ListRowAction } from "@/components/list";
import { FormFooter } from "@/components/form-row";
import { Card } from "@/components/card";

afterEach(cleanup);

describe("ListRow", () => {
  it("keeps rows on the page color and marks the selected one", () => {
    const { container, rerender } = render(<ListRow title="a" />);
    const row = container.firstElementChild as HTMLElement;
    expect(row.className.split(" ")).not.toContain("bg-hover");

    rerender(<ListRow title="a" selected />);
    expect(row.className).toContain("bg-selected");
    expect(row.getAttribute("data-selected")).toBe("true");
  });

  it("clicks and opens with Enter, but tray clicks do not reach the row", () => {
    const onClick = vi.fn();
    const onAction = vi.fn();
    render(
      <ListRow
        title="web"
        onClick={onClick}
        actions={
          <ListRowAction label="Edit" onClick={onAction}>
            <span />
          </ListRowAction>
        }
      />,
    );
    // A row with its own buttons is a group named by its title.
    const row = screen.getByRole("group", { name: "web" });
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onClick).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText("Edit"));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is a plain button when it holds no buttons", () => {
    const onClick = vi.fn();
    render(<ListRow title="db" onClick={onClick} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "db" }), {
      key: " ",
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("shows a dimmed row with dim title text, not see through", () => {
    const { container } = render(<ListRow title="old" dimmed />);
    const row = container.firstElementChild as HTMLElement;
    expect(row.className).not.toContain("opacity-");
    expect(screen.getByText("old").className).toContain("text-fg-dim");
  });

  it("is one row high, with its buttons always visible", () => {
    render(
      <ListRow
        title="a"
        detail="second fact"
        end={<span>48%</span>}
        actions={
          <ListRowAction label="More">
            <span />
          </ListRowAction>
        }
      />,
    );
    const row = screen.getByRole("group", { name: "a" });
    expect(row.className).toContain("h-row");
    expect(row.className).toContain("items-center");
    const tray = screen.getByLabelText("More").parentElement as HTMLElement;
    expect(tray.className).not.toMatch(/hidden|group-hover|opacity-0/);
    expect(screen.getByText("second fact").parentElement).toBe(row);
  });

  it("fills the row menu and the right click menu with the same items", async () => {
    const remove = vi.fn();
    render(
      <ListRow
        title="host"
        menu={[{ id: "rm", label: "Remove", onSelect: remove }]}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("group", { name: "host" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual(["Remove"]);
    fireEvent.click(items[0]);
    expect(remove).toHaveBeenCalled();
    expect(screen.getByLabelText("common.moreActions")).toBeTruthy();
  });
});

describe("ListGroup", () => {
  it("toggles and shows the empty text when open with no items", () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <ListGroup
        title="Prod"
        count={0}
        open={false}
        onToggle={onToggle}
        emptyText="Nothing here"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Prod/ }));
    expect(onToggle).toHaveBeenCalled();
    expect(screen.queryByText("Nothing here")).toBeNull();

    rerender(
      <ListGroup
        title="Prod"
        count={0}
        open
        onToggle={onToggle}
        emptyText="Nothing here"
      />,
    );
    expect(screen.getByText("Nothing here")).toBeTruthy();
  });
});

describe("List", () => {
  it("shows the empty slot only without rows", () => {
    const { rerender } = render(
      <List fill empty={<span>empty</span>}>
        {[false, null]}
      </List>,
    );
    expect(screen.getByText("empty")).toBeTruthy();
    rerender(
      <List fill empty={<span>empty</span>}>
        <ListRow title="row" />
      </List>,
    );
    expect(screen.queryByText("empty")).toBeNull();
  });

  it("keeps the line under the last row when it fills its pane", () => {
    const { container, rerender } = render(
      <List fill>
        <ListRow title="one" />
        <ListRow title="two" />
      </List>,
    );
    const list = container.firstElementChild as HTMLElement;
    expect(list.className).not.toContain("last-child]:border-b-0");
    for (const row of list.children) expect(row.className).toContain("line-b");
    rerender(
      <List>
        <ListRow title="one" />
      </List>,
    );
    // A boxed list: the box draws the last line.
    expect(list.className).toContain("rounded-card");
    expect(list.className).toContain("line-box");
  });
});

describe("List in a card", () => {
  it("uses the box of a flush card and drops its own", () => {
    const { container } = render(
      <Card title="Tabs" flush>
        <List label="tabs">
          <ListRow title="one" />
        </List>
      </Card>,
    );
    const list = container.querySelector("[data-slot=list]") as HTMLElement;
    expect(list.getAttribute("data-bare")).toBe("true");
    expect(list.className).not.toContain("line-box");
    expect(list.className).not.toContain("rounded-card");
    expect(list.className).toContain("last-child]:border-b-0");
  });

  it("keeps its own box in a padded card", () => {
    const { container } = render(
      <Card title="Tabs">
        <List label="tabs">
          <ListRow title="one" />
        </List>
      </Card>,
    );
    const list = container.querySelector("[data-slot=list]") as HTMLElement;
    expect(list.getAttribute("data-bare")).toBeNull();
    expect(list.className).toContain("line-box");
  });
});

describe("FormFooter", () => {
  it("shows the unsaved note, delete and a saving state", () => {
    const onSave = vi.fn();
    const onDelete = vi.fn();
    const { rerender } = render(
      <FormFooter
        dirty
        onSave={onSave}
        onCancel={() => {}}
        onDelete={onDelete}
      />,
    );
    expect(screen.getByText("common.unsavedChanges")).toBeTruthy();
    fireEvent.click(screen.getByText("common.delete"));
    expect(onDelete).toHaveBeenCalled();
    fireEvent.click(screen.getByText("common.save"));
    expect(onSave).toHaveBeenCalled();

    rerender(<FormFooter saving onSave={onSave} />);
    const saving = screen.getByText("common.saving").closest("button");
    expect(saving?.disabled).toBe(true);
  });

  it("lets a status replace the unsaved note", () => {
    render(<FormFooter dirty status="2 errors" onSave={() => {}} />);
    expect(screen.getByText("2 errors")).toBeTruthy();
    expect(screen.queryByText("common.unsavedChanges")).toBeNull();
  });
});
