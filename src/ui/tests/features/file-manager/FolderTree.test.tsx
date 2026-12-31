import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import FolderTree from "@/features/file-manager/components/FolderTree";

beforeEach(() => {
  // jsdom has no layout, and the tree skips items that take no room.
  for (const side of ["offsetHeight", "offsetWidth"] as const)
    vi.spyOn(HTMLElement.prototype, side, "get").mockReturnValue(20);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const show = (selectedId?: string) =>
  render(
    <FolderTree.Root selectedId={selectedId}>
      <FolderTree.Item id="/etc" label="etc" />
      <FolderTree.Item id="/home" label="home" />
      <FolderTree.Item id="/var" label="var" />
    </FolderTree.Root>,
  );

describe("folder tree keys", () => {
  it("is one Tab stop that starts at the picked folder", () => {
    show("/home");
    const tree = screen.getByRole("tree");
    expect(tree.tabIndex).toBe(0);
    fireEvent.focus(tree);
    const home = screen.getByRole("treeitem", { name: "home" });
    expect(document.activeElement).toBe(home);
    expect(tree.tabIndex).toBe(-1);
    // Not prevented, so the browser moves on out of the tree.
    expect(fireEvent.keyDown(home, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(home, { key: "Tab", shiftKey: true })).toBe(true);
  });

  it("moves with the arrow keys, Home and End", () => {
    show();
    const tree = screen.getByRole("tree");
    fireEvent.focus(tree);
    const at = () => document.activeElement?.getAttribute("data-id");
    expect(at()).toBe("/etc");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(at()).toBe("/home");
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(at()).toBe("/var");
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(at()).toBe("/etc");
  });
});
