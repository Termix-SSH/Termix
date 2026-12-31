import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FileManagerGrid } from "@/features/file-manager/FileManagerGrid";
import type { FileItem } from "@/features/file-manager/host-types";

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 100,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * 100,
        size: 100,
      })),
    scrollToIndex: vi.fn(),
    measureElement: () => {},
    measure: () => {},
  }),
}));

const files: FileItem[] = ["a", "b", "c"].map((name) => ({
  name,
  path: `/${name}`,
  type: "file",
}));

const box = (left: number, top: number, width: number, height: number) =>
  ({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
  }) as DOMRect;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("dragging a box over files", () => {
  it.each(["list", "grid"] as const)(
    "picks only what the box covers (%s)",
    (viewMode) => {
      // One file under the other, 100px apart, each 90px high.
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
        function (this: Element) {
          const path = this.getAttribute("data-file-path");
          if (!path) return box(0, 0, 400, 400);
          const at = files.findIndex((file) => file.path === path);
          return box(10, at * 100, 90, 90);
        },
      );
      const onSelectionChange = vi.fn();
      render(
        <FileManagerGrid
          files={files}
          selectedFiles={[]}
          viewMode={viewMode}
          onFileOpen={vi.fn()}
          onSelectionChange={onSelectionChange}
          onRefresh={vi.fn()}
        />,
      );
      const grid = screen.getByRole("grid", { name: "nav.files" });
      fireEvent.mouseDown(grid, { button: 0, clientX: 300, clientY: 195 });
      fireEvent.mouseMove(grid, { clientX: 20, clientY: 105 });
      expect(onSelectionChange).toHaveBeenLastCalledWith([files[1]]);
    },
  );
});
