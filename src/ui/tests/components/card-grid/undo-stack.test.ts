import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useUndoStack } from "@/components/card-grid/undo-stack";

describe("useUndoStack", () => {
  it("undoes and redoes in order", () => {
    const { result } = renderHook(() => useUndoStack<number>());
    expect(result.current.canUndo).toBe(false);
    act(() => result.current.record(1));
    act(() => result.current.record(2));
    expect(result.current.canUndo).toBe(true);
    let shown = 3;
    act(() => {
      shown = result.current.undo(shown) ?? shown;
    });
    expect(shown).toBe(2);
    act(() => {
      shown = result.current.undo(shown) ?? shown;
    });
    expect(shown).toBe(1);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.undo(shown)).toBeNull();
    act(() => {
      shown = result.current.redo(shown) ?? shown;
    });
    expect(shown).toBe(2);
    expect(result.current.canRedo).toBe(true);
  });

  it("drops redo after a new change and clears", () => {
    const { result } = renderHook(() => useUndoStack<number>());
    act(() => result.current.record(1));
    act(() => {
      result.current.undo(2);
    });
    expect(result.current.canRedo).toBe(true);
    act(() => result.current.record(5));
    expect(result.current.canRedo).toBe(false);
    act(() => result.current.clear());
    expect(result.current.canUndo).toBe(false);
  });

  it("keeps the last 50 steps", () => {
    const { result } = renderHook(() => useUndoStack<number>());
    act(() => {
      for (let i = 0; i < 60; i++) result.current.record(i);
    });
    let shown = 60;
    let steps = 0;
    act(() => {
      for (;;) {
        const next = result.current.undo(shown);
        if (next === null) break;
        shown = next;
        steps++;
      }
    });
    expect(steps).toBe(50);
    expect(shown).toBe(10);
  });
});
