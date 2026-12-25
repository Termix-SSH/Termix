import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { LintKind } from "./lint-kind";
import type { Problem } from "./problems";

/** Underlines and gutter marks. The parsers load with the first check. */
export function lintExtension(
  kind: LintKind,
  translate: (problem: Problem) => string,
  onProblems: (problems: (Problem & { message: string })[]) => void,
): Extension {
  return [
    lintGutter(),
    linter(
      async (view): Promise<Diagnostic[]> => {
        const { findProblems } = await import("./problems");
        const found = findProblems(kind, view.state.doc.toString()).map(
          (problem) => ({ ...problem, message: translate(problem) }),
        );
        onProblems(found);
        return found.map(({ from, to, message }) => ({
          from,
          to,
          severity: "error",
          message,
        }));
      },
      { delay: 500 },
    ),
    EditorView.theme({
      ".cm-tooltip": {
        backgroundColor: "var(--tmx-frame)",
        color: "var(--tmx-fg)",
        border: "var(--tmx-line-width) solid var(--tmx-line)",
      },
    }),
  ];
}
