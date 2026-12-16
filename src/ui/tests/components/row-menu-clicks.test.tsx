import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ListRow } from "@/components/list-row";
import { Table } from "@/components/table";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

async function pick(name: string) {
  fireEvent.keyDown(
    screen.getByRole("button", { name: "common.moreActions" }),
    {
      key: "Enter",
    },
  );
  fireEvent.click(await screen.findByRole("menuitem", { name }));
}

it("runs a list row menu action without selecting the row", async () => {
  const onSelect = vi.fn();
  const remove = vi.fn();
  render(
    <ListRow
      title="web-1"
      onSelect={onSelect}
      actions={[{ id: "delete", label: "Delete", onSelect: remove }]}
    />,
  );
  await pick("Delete");
  expect(remove).toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("web-1"));
  expect(onSelect).toHaveBeenCalledTimes(1);
});

it("runs a table row menu action without opening the row", async () => {
  const open = vi.fn();
  const remove = vi.fn();
  render(
    <Table
      rows={["web-1"]}
      rowKey={(row) => row}
      label="Hosts"
      columns={[{ id: "name", header: "Name", cell: (row) => row }]}
      openOnClick
      onRowOpen={open}
      rowActions={() => [{ id: "delete", label: "Delete", onSelect: remove }]}
    />,
  );
  await pick("Delete");
  expect(remove).toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});
