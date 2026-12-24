import React, { useEffect, useRef } from "react";
import { MergeView, unifiedMergeView } from "@codemirror/merge";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";
import { getLanguageExtension } from "@/components/code-editor";
import { useTheme } from "@/components/theme-provider";

interface CodeDiffProps {
  fileName: string;
  original: string;
  modified: string;
  sideBySide: boolean;
  showLineNumbers: boolean;
}

const plain = { backgroundColor: "var(--color-content) !important" };
const marked = { backgroundColor: "var(--color-group) !important" };

// The merge view brings colors of its own; these are the theme's.
const fill = EditorView.theme({
  "&": { height: "100%", fontSize: "var(--tmx-font-normal)", ...plain },
  ".cm-scroller": { overflow: "auto" },
  ".cm-gutters": {
    ...plain,
    borderRightColor: "var(--color-line) !important",
  },
  ".cm-changedLine, .cm-deletedChunk, .cm-insertedLine": marked,
  ".cm-deletedText, .cm-deletedChunk .cm-deletedText": {
    background: "var(--color-selected) !important",
  },
  ".cm-changedLineGutter": {
    background: "var(--color-ok) !important",
  },
  ".cm-deletedLineGutter": {
    background: "var(--color-error) !important",
  },
});

/** Read only diff of two texts, in the app theme. */
export function CodeDiff({
  fileName,
  original,
  modified,
  sideBySide,
  showLineNumbers,
}: CodeDiffProps) {
  const host = useRef<HTMLDivElement>(null);
  const { mode } = useTheme();

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const language = getLanguageExtension(fileName);
    const extensions: Extension[] = [
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      // Before oneDark, so these win over its backgrounds.
      fill,
      ...(mode === "dark" ? [oneDark] : []),
    ];
    if (language) extensions.push(language);
    if (showLineNumbers) extensions.push(lineNumbers());

    if (sideBySide) {
      const view = new MergeView({
        a: { doc: original, extensions },
        b: { doc: modified, extensions },
        parent,
        gutter: true,
      });
      view.dom.style.height = "100%";
      view.dom.style.overflow = "auto";
      return () => view.destroy();
    }
    const view = new EditorView({
      doc: modified,
      extensions: [
        ...extensions,
        unifiedMergeView({ original, mergeControls: false }),
      ],
      parent,
    });
    return () => view.destroy();
  }, [fileName, original, modified, sideBySide, showLineNumbers, mode]);

  return <div ref={host} className="h-full min-h-0" data-testid="code-diff" />;
}
