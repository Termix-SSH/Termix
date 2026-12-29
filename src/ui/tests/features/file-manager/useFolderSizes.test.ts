import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { FileItem } from "@/features/file-manager/host-types";
import { useFolderSizes } from "@/features/file-manager/useFolderSizes";

const getDirectorySizes = vi.hoisted(() => vi.fn());
vi.mock("@/features/file-manager/api/properties-api", () => ({
  getDirectorySizes,
}));

const folders = (parent: string, count: number): FileItem[] =>
  Array.from({ length: count }, (_, i) => ({
    name: `d${i}`,
    path: `${parent}/d${i}`,
    type: "directory",
  }));

it("stops asking for sizes of a folder that was left", async () => {
  const waiting: Array<() => void> = [];
  getDirectorySizes.mockImplementation(
    () => new Promise((resolve) => waiting.push(() => resolve({}))),
  );
  const first = folders("/srv/a", 30);
  const { rerender } = renderHook(
    ({ files }) => useFolderSizes(files, "s", false),
    { initialProps: { files: first } },
  );
  expect(getDirectorySizes).toHaveBeenCalledTimes(2);
  rerender({ files: [] });
  await act(async () => waiting.forEach((answer) => answer()));
  expect(getDirectorySizes).toHaveBeenCalledTimes(2);
});
