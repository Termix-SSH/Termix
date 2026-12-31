import type React from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useFileDrop } from "@/features/remote-desktop/guacamole-drop-hook";

const file = new File(["a"], "a.txt");
const drag = (types = ["Files"]) =>
  ({
    preventDefault: vi.fn(),
    dataTransfer: { types, files: [file], items: [], getData: () => "" },
  }) as unknown as React.DragEvent;

function drop(allowUpload: boolean, offers: boolean) {
  const calls = { upload: vi.fn(), unavailable: vi.fn(), offer: vi.fn() };
  const { result } = renderHook(() =>
    useFileDrop(
      allowUpload,
      calls.upload,
      calls.unavailable,
      offers ? calls.offer : null,
    ),
  );
  return { result, calls };
}

describe("files dropped on a session", () => {
  it("go to the drive when there is one", () => {
    const { result, calls } = drop(true, true);
    act(() => result.current.handleDrop(drag()));
    expect(calls.upload).toHaveBeenCalledWith([file]);
    expect(calls.offer).not.toHaveBeenCalled();
  });

  it("go on the session's clipboard without a drive", async () => {
    const { result, calls } = drop(false, true);
    act(() => result.current.handleDragEnter(drag()));
    expect(result.current.isDraggingFiles).toBe(true);
    act(() => result.current.handleDrop(drag()));
    expect(result.current.isDraggingFiles).toBe(false);
    expect(await calls.offer.mock.calls[0][0].files()).toEqual([
      { path: "a.txt", file },
    ]);
    expect(calls.unavailable).not.toHaveBeenCalled();
  });

  it("say so when the session takes none", () => {
    const { result, calls } = drop(false, false);
    act(() => result.current.handleDragEnter(drag()));
    expect(result.current.isDraggingFiles).toBe(false);
    act(() => result.current.handleDrop(drag()));
    expect(calls.unavailable).toHaveBeenCalledOnce();
  });

  it("are the only thing it looks at", () => {
    const { result, calls } = drop(false, true);
    const text = drag(["text/plain"]);
    act(() => result.current.handleDrop(text));
    expect(text.preventDefault).not.toHaveBeenCalled();
    expect(calls.offer).not.toHaveBeenCalled();
  });
});
