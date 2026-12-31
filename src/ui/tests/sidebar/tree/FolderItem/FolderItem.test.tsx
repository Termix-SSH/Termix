import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { type HostFolder } from "@/types/ui-types";
import { FolderItem } from "@/sidebar/tree/FolderItem/FolderItem";
import { folderHostCount } from "@/sidebar/tree/FolderItem/folder-host-count";

vi.mock("@/sidebar/tree/HostItem/HostItem", () => ({
  HostItem: () => null,
  statusCheckEnabled: () => true,
}));

vi.mock("@/sidebar/FolderAuthOverrideModal", () => ({
  FolderAuthOverrideModal: () => (
    <div role="dialog">
      <input aria-label="login" />
    </div>
  ),
}));

const folder = {
  name: "Production",
  path: "Production",
  children: [],
} as unknown as HostFolder;

function renderFolder(onToggleFolder = vi.fn(), target = folder) {
  const noop = vi.fn();
  render(
    <FolderItem
      folder={target}
      depth={0}
      stripeIndex={0}
      searching={false}
      open={false}
      reorderEdge={null}
      onToggleFolder={onToggleFolder}
      selectionMode={false}
      selectedHostIds={new Set()}
      onToggleSelectFolder={noop}
      onManageFolder={noop}
      onDeleteFolder={noop}
      onOpenAllSessions={noop}
      onMoveHostsToFolder={noop}
      draggedHostIds={null}
    />,
  );
  return onToggleFolder;
}

it("never nests the folder actions inside a button element", () => {
  renderFolder();
  for (const button of document.querySelectorAll("button")) {
    expect(button.parentElement?.closest("button")).toBeNull();
  }
});

it("toggles the folder by click, Enter and Space", () => {
  const onToggle = renderFolder();
  const header = document.querySelector('[role="treeitem"][aria-expanded]')!;
  fireEvent.click(header);
  fireEvent.keyDown(header, { key: "Enter" });
  fireEvent.keyDown(header, { key: " " });
  expect(onToggle).toHaveBeenCalledTimes(3);
  expect(onToggle).toHaveBeenCalledWith("Production");
});

it("ignores keys pressed on a folder action", () => {
  const onToggle = renderFolder();
  const action = document.querySelector("button")!;
  fireEvent.keyDown(action, { key: "Enter" });
  expect(onToggle).not.toHaveBeenCalled();
});

it("marks a folder of managed hosts and hides rename and delete", () => {
  const managed = {
    ...folder,
    children: [{ id: "1", name: "a", lock: { pluginName: "Sync" } }],
  } as unknown as HostFolder;
  renderFolder(vi.fn(), managed);
  expect(
    document.querySelector('[data-testid="folder-managed-marker"]'),
  ).not.toBeNull();
  const titles = [...document.querySelectorAll("button")].map((b) => b.title);
  expect(titles).not.toContain("hosts.editFolder");
  expect(titles).not.toContain("hosts.deleteFolder");
});

it("leaves a normal folder editable", () => {
  renderFolder();
  expect(
    document.querySelector('[data-testid="folder-managed-marker"]'),
  ).toBeNull();
  const titles = [...document.querySelectorAll("button")].map((b) => b.title);
  expect(titles).toContain("hosts.editFolder");
});

it("offers no edit or delete on a folder that only holds shared hosts", () => {
  const shared = {
    ...folder,
    children: [{ id: "1", name: "a", isShared: true, enableSsh: true }],
  } as unknown as HostFolder;
  renderFolder(vi.fn(), shared);
  const titles = () =>
    [...document.querySelectorAll("button")].map((b) => b.title);
  expect(titles()).toContain("hosts.openAllSessions");
  expect(titles()).not.toContain("hosts.editFolder");
  expect(titles()).not.toContain("hosts.deleteFolder");
  expect(titles()).not.toContain("hostDefaults.folderDefaultsAction");
  cleanup();
  renderFolder(vi.fn(), { ...shared, saved: true });
  expect(titles()).toContain("hosts.editFolder");
});

it("offers a personal login only on folders with shared hosts", () => {
  const shared = {
    ...folder,
    children: [{ id: "1", name: "a", isShared: true, enableSsh: true }],
  } as unknown as HostFolder;
  renderFolder(vi.fn(), shared);
  const titles = [...document.querySelectorAll("button")].map((b) => b.title);
  expect(titles).toContain("sharing.folderLogin.action");
});

it("has no personal login on a folder of your own hosts", () => {
  const own = {
    ...folder,
    children: [{ id: "1", name: "a" }],
  } as unknown as HostFolder;
  renderFolder(vi.fn(), own);
  const titles = [...document.querySelectorAll("button")].map((b) => b.title);
  expect(titles).not.toContain("sharing.folderLogin.action");
});

it("counts sub-hosts in the folder total", () => {
  const nested = {
    ...folder,
    children: [
      {
        id: "1",
        name: "a",
        status: "online",
        childHosts: [{ id: "2", name: "b", status: "online" }],
      },
      { id: "3", name: "c", status: "online" },
    ],
  } as unknown as HostFolder;
  expect(folderHostCount(nested)).toBe(3);
  renderFolder(vi.fn(), nested);
  expect(document.body.textContent).toContain("3/3");
});

it("puts the folder actions in one menu button for touch screens", () => {
  renderFolder();
  const menu = [...document.querySelectorAll("button")].filter((b) =>
    b.closest("span")?.className.includes("[@media(hover:none)]:flex"),
  );
  expect(menu).toHaveLength(1);
  expect(menu[0].getAttribute("aria-label")).toBeTruthy();
});

it("keeps the folder name readable on hover in a narrow sidebar", () => {
  renderFolder();
  const row = document.querySelector(".group\\/folder")!;
  expect(row.className).toContain("@container/frow");
  const icons = document.querySelector('[data-folder-actions="icons"]')!;
  const menu = document.querySelector('[data-folder-actions="narrow-menu"]')!;
  expect(icons.className).toContain("@sm/frow:group-hover/folder:flex");
  expect(icons.className).not.toMatch(/(^| )group-hover\/folder:flex/);
  expect(menu.className).toContain("@sm/frow:hidden!");
  expect(menu.className).toContain("has-[[data-state=open]]:flex");
  expect(menu.querySelector("button")).not.toBeNull();
});

it("opens the folder's own actions on a right click", () => {
  const onToggle = renderFolder();
  const header = document.querySelector('[role="treeitem"][aria-expanded]')!;
  const passed = fireEvent.contextMenu(header);
  // The menu of the empty space behind it stays shut when this is prevented.
  expect(passed).toBe(false);
  const items = [...document.querySelectorAll('[role="menuitem"]')].map(
    (item) => item.textContent,
  );
  expect(items).toContain("hosts.editFolder");
  expect(items).toContain("hosts.deleteFolder");
  expect(onToggle).not.toHaveBeenCalled();
});

it("does not open the folder when its login dialog is clicked", async () => {
  const shared = {
    ...folder,
    children: [{ id: "1", name: "a", isShared: true, enableSsh: true }],
  } as unknown as HostFolder;
  const onToggle = renderFolder(vi.fn(), shared);
  fireEvent.click(
    document.querySelector('button[title="sharing.folderLogin.action"]')!,
  );
  fireEvent.click(await screen.findByRole("textbox", { name: "login" }));
  expect(onToggle).not.toHaveBeenCalled();
});
