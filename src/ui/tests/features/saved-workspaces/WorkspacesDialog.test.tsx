import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/app-api", async (original) => ({
  ...(await original<object>()),
  useTranslation: () => ({ t: translate, language: "en" }),
}));

import { WorkspacesDialog } from "@/features/saved-workspaces/WorkspacesDialog";
import type { WorkspaceActions } from "@/features/saved-workspaces/actions";

const translate = (key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;

const row = (id: number, name: string) => ({
  id,
  name,
  syncId: `s${id}`,
  tabCount: id,
  updatedAt: "",
});

let actions: Record<keyof WorkspaceActions, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  actions = {
    list: vi.fn(async () => [row(1, "Morning"), row(2, "Prod")]),
    open: vi.fn(async () => true),
    openBySyncId: vi.fn(),
    saveOpenTabs: vi.fn(async () => {}),
    rename: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    reorder: vi.fn(async () => {}),
    showDialog: vi.fn(),
    subscribe: vi.fn(),
    isDialogOpen: vi.fn(),
  };
});
afterEach(cleanup);

const show = () =>
  render(<WorkspacesDialog actions={actions as unknown as WorkspaceActions} />);

async function pick(name: string, item: string) {
  const line = (await screen.findByText(name)).closest(
    "[data-slot=list-row]",
  ) as HTMLElement;
  fireEvent.contextMenu(line);
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

describe("WorkspacesDialog", () => {
  it("saves the open tabs under a new name", async () => {
    show();
    await screen.findByText("Morning");
    fireEvent.change(screen.getByLabelText("nameLabel"), {
      target: { value: " Evening " },
    });
    fireEvent.click(screen.getByRole("button", { name: "save" }));
    await vi.waitFor(() =>
      expect(actions.saveOpenTabs).toHaveBeenCalledWith({ name: "Evening" }),
    );
    await vi.waitFor(() => expect(actions.list).toHaveBeenCalledTimes(2));
  });

  it("asks before it replaces one of the same name", async () => {
    show();
    await screen.findByText("Morning");
    const save = () => {
      fireEvent.change(screen.getByLabelText("nameLabel"), {
        target: { value: "Prod" },
      });
      fireEvent.click(screen.getByRole("button", { name: "save" }));
    };
    save();
    await screen.findByRole("dialog", { name: "updateTitle Prod" });
    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    expect(actions.saveOpenTabs).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "save" })).toHaveProperty(
        "disabled",
        false,
      ),
    );
    save();
    fireEvent.click(await screen.findByRole("button", { name: "update" }));
    await vi.waitFor(() =>
      expect(actions.saveOpenTabs).toHaveBeenCalledWith({ id: 2 }),
    );
  });

  it("says under the field what is wrong", async () => {
    actions.saveOpenTabs.mockRejectedValue(new Error("Too many"));
    show();
    await screen.findByText("Morning");
    fireEvent.click(screen.getByRole("button", { name: "save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("nameNeeded");
    fireEvent.change(screen.getByLabelText("nameLabel"), {
      target: { value: "A" },
    });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Too many");
  });

  it("opens one in place of the open tabs, or next to them", async () => {
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: "openNamed Prod" }),
    );
    expect(actions.showDialog).toHaveBeenCalledWith(false);
    expect(actions.open).toHaveBeenCalledWith(2, true);
    await pick("Morning", "addToOpen");
    expect(actions.open).toHaveBeenLastCalledWith(1, false);
  });

  it("renames, moves and deletes from the row menu", async () => {
    show();
    await pick("Morning", "rename");
    const field = screen.getByLabelText("renameLabel Morning");
    fireEvent.change(field, { target: { value: "Noon" } });
    fireEvent.submit(field.closest("form")!);
    await vi.waitFor(() =>
      expect(actions.rename).toHaveBeenCalledWith(1, "Noon"),
    );
    await pick("Morning", "moveDown");
    await vi.waitFor(() =>
      expect(actions.reorder).toHaveBeenCalledWith([2, 1]),
    );
    await pick("Prod", "delete");
    const no = await screen.findByRole("dialog", { name: "deleteTitle Prod" });
    fireEvent.keyDown(no, { key: "Escape" });
    await screen.findByRole("dialog", { name: "title" });
    expect(actions.remove).not.toHaveBeenCalled();
    expect(actions.showDialog).not.toHaveBeenCalled();
    await pick("Prod", "delete");
    const yes = await screen.findByRole("button", { name: "delete" });
    fireEvent.click(yes);
    await vi.waitFor(() => expect(actions.remove).toHaveBeenCalledWith(2));
  });

  it("ends only the rename on Escape", async () => {
    show();
    await pick("Morning", "rename");
    fireEvent.keyDown(screen.getByLabelText("renameLabel Morning"), {
      key: "Escape",
    });
    expect(screen.queryByLabelText("renameLabel Morning")).toBeNull();
    expect(actions.showDialog).not.toHaveBeenCalled();
  });

  it("says when there are none, and tries again after an error", async () => {
    actions.list.mockRejectedValueOnce(new Error("offline"));
    actions.list.mockResolvedValueOnce([]);
    show();
    expect((await screen.findByRole("alert")).textContent).toBe("loadFailed");
    fireEvent.click(screen.getByRole("button", { name: "retry" }));
    expect(await screen.findByText("empty")).toBeTruthy();
  });
});
