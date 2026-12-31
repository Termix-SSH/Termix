import { useCallback, useMemo, useRef, useState } from "react";

const LIMIT = 50;

/**
 * Undo and redo for a layout being edited. `record` takes the layout as it
 * was before a change; `undo` and `redo` take the one on screen and give
 * back the one to show, or null when there is none.
 */
export function useUndoStack<T>() {
  const past = useRef<T[]>([]);
  const future = useRef<T[]>([]);
  const [, setVersion] = useState(0);
  const bump = () => setVersion((version) => version + 1);

  const record = useCallback((before: T) => {
    past.current = [...past.current.slice(-(LIMIT - 1)), before];
    future.current = [];
    bump();
  }, []);

  const undo = useCallback((current: T): T | null => {
    const previous = past.current.at(-1);
    if (previous === undefined) return null;
    past.current = past.current.slice(0, -1);
    future.current = [...future.current, current];
    bump();
    return previous;
  }, []);

  const redo = useCallback((current: T): T | null => {
    const next = future.current.at(-1);
    if (next === undefined) return null;
    future.current = future.current.slice(0, -1);
    past.current = [...past.current, current];
    bump();
    return next;
  }, []);

  const clear = useCallback(() => {
    past.current = [];
    future.current = [];
    bump();
  }, []);

  const canUndo = past.current.length > 0;
  const canRedo = future.current.length > 0;
  return useMemo(
    () => ({ record, undo, redo, clear, canUndo, canRedo }),
    [record, undo, redo, clear, canUndo, canRedo],
  );
}
