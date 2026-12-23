import { useCallback, useEffect, useRef, useState } from "react";
import type { AskConflict, Conflict } from "./save";

export interface ConflictQuestion<T> extends Conflict<T> {
  answer: (takeTheirs: string[] | null) => void;
}

/** The open question of a save, for the form to draw, and how to ask one. */
export function useConflict<T>(): {
  ask: AskConflict<T>;
  question: ConflictQuestion<T> | null;
} {
  const [question, setQuestion] = useState<ConflictQuestion<T> | null>(null);
  const open = useRef<ConflictQuestion<T> | null>(null);
  const ask = useCallback<AskConflict<T>>(
    (conflict) =>
      new Promise((resolve) => {
        const next: ConflictQuestion<T> = {
          ...conflict,
          answer: (takeTheirs) => {
            open.current = null;
            setQuestion(null);
            resolve(takeTheirs);
          },
        };
        open.current = next;
        setQuestion(next);
      }),
    [],
  );
  // A form that goes away with the question open saves nothing.
  useEffect(() => () => open.current?.answer(null), []);
  return { ask, question };
}
