import type {
  KeybindingAction,
  TermixApp,
  KeybindingRunContext,
} from "@/app-api";
import { fetchSnippet, runInSession } from "@/features/snippets/run-flows";

/** Stored as action.type; kept from 2.8 so saved bindings keep working. */
export const RUN_SNIPPET_ACTION = "runSnippet";

export function snippetIdOf(action: KeybindingAction): string {
  return typeof action.snippetId === "string" ? action.snippetId : "";
}

export function validateRunSnippet(action: KeybindingAction): string | null {
  return /^\d+$/.test(snippetIdOf(action))
    ? null
    : "keybindings.snippetRequired";
}

/** Runs a bound snippet in the terminal the key was pressed in. */
export function runSnippetBinding(
  app: Pick<TermixApp, "api" | "t" | "confirm">,
  action: KeybindingAction,
  context: KeybindingRunContext,
): void {
  void fetchSnippet(app, Number(snippetIdOf(action))).then((snippet) => {
    if (!snippet) return;
    void runInSession(
      app,
      { ...snippet, isNote: false },
      { sessionId: context.sessionId, send: context.send },
      context.host ?? null,
      { pressEnter: action.appendEnter !== false },
    );
  });
}
