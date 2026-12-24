import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSaveCheck } from "@/components/editor-lint/use-save-check";

const confirm = vi.fn(async () => true);
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => confirm,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const broken = '{ "a": }';

describe("useSaveCheck", () => {
  it("asks once for a broken file and again after it was fixed", async () => {
    confirm.mockClear();
    const { result } = renderHook(() => useSaveCheck());
    expect(await result.current.quiet("/a.json", broken)).toBe(false);
    expect(await result.current.ask("/a.json", broken)).toBe(true);
    expect(await result.current.ask("/a.json", broken)).toBe(true);
    expect(await result.current.quiet("/a.json", broken)).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(await result.current.ask("/a.json", "{}")).toBe(true);
    expect(await result.current.ask("/a.json", broken)).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("does not save after a no", async () => {
    confirm.mockResolvedValueOnce(false);
    const { result } = renderHook(() => useSaveCheck());
    expect(await result.current.ask("/b.yaml", "a: 1\na: 2\n")).toBe(false);
  });

  it("never asks about other files", async () => {
    confirm.mockClear();
    const { result } = renderHook(() => useSaveCheck());
    expect(await result.current.ask("/a.txt", broken)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
});
