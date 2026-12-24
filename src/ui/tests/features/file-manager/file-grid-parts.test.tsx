import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

import {
  CreateIntentGridItem,
  CreateIntentListItem,
  DirSize,
} from "@/features/file-manager/file-grid-parts";
import { getFileIcon } from "@/features/file-manager/file-icons";
import { getFileTypeColor } from "@/features/file-manager/file-icons";
import type { FileItem } from "@/features/file-manager/host-types";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const file = (name: string, extra: Partial<FileItem> = {}): FileItem => ({
  name,
  path: `/${name}`,
  type: "file",
  ...extra,
});

describe("file icons", () => {
  it("colors folders and links as accent and files as dim", () => {
    expect(getFileTypeColor(file("a", { type: "directory" }))).toBe(
      "text-accent",
    );
    expect(getFileTypeColor(file("a", { type: "link" }))).toBe("text-accent");
    expect(getFileTypeColor(file("a"))).toBe("text-fg-dim");
  });

  it("picks an icon for every kind of file and size", () => {
    const names = [
      "a.txt",
      "b.png",
      "c.mp4",
      "d.mp3",
      "e.zip",
      "f.ts",
      "g.yaml",
      "h.bin",
      "noext",
    ];
    const kinds = new Set<string>();
    for (const name of names) {
      const { container } = render(<>{getFileIcon(file(name))}</>);
      kinds.add(container.innerHTML.replace(/class="[^"]*"/, ""));
      cleanup();
    }
    expect(kinds.size).toBeGreaterThan(5);

    const sizes: Array<[FileItem, "grid" | "list", boolean, string]> = [
      [file("d", { type: "directory" }), "grid", false, "size-control"],
      [file("d", { type: "directory" }), "list", false, "size-6"],
      [file("l", { type: "link" }), "grid", true, "size-6"],
      [
        file("l", { type: "link", linkTargetType: "directory" } as never),
        "list",
        true,
        "size-4",
      ],
    ];
    for (const [item, mode, compact, size] of sizes) {
      const { container } = render(<>{getFileIcon(item, mode, compact)}</>);
      expect(container.querySelector("svg")?.getAttribute("class")).toContain(
        size,
      );
      cleanup();
    }
  });

  it("shows a spinner, a dash or a size for folder sizes", () => {
    const { container, rerender } = render(<DirSize v={undefined} />);
    expect(container.querySelector("svg, [role=status], span")).toBeTruthy();
    rerender(<DirSize v={null} />);
    expect(container.textContent).toBe("-");
    rerender(<DirSize v={2048} />);
    expect(container.textContent).toMatch(/2/);
  });
});

const intent = (type: "file" | "directory") => ({
  id: "i1",
  type,
  defaultName: "new",
  currentName: "new",
});

describe.each([
  ["grid", CreateIntentGridItem],
  ["list", CreateIntentListItem],
])("create item in %s view", (_view, Item) => {
  it("confirms a trimmed name with Enter, once", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <Item
        intent={intent("directory")}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    const input = screen.getByPlaceholderText("fileManager.folderName");
    fireEvent.change(input, { target: { value: "  logs " } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("logs");
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels on an empty name", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <Item
        intent={intent("file")}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    const input = screen.getByPlaceholderText("fileManager.fileName");
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.blur(input);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("cancels with Escape, once", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <Item
        intent={intent("file")}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    const input = screen.getByPlaceholderText("fileManager.fileName");
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.keyDown(input, { key: "a" });
    fireEvent.blur(input);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("focuses and selects the name after a moment", () => {
    vi.useFakeTimers();
    render(<Item intent={intent("file")} />);
    const input = screen.getByPlaceholderText(
      "fileManager.fileName",
    ) as HTMLInputElement;
    vi.advanceTimersByTime(60);
    expect(document.activeElement).toBe(input);
  });
});
