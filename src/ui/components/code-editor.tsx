import React, {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import CodeMirror from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  loadLanguage,
  type LanguageName,
} from "@uiw/codemirror-extensions-langs";
import { EditorView, keymap } from "@codemirror/view";
import { Prec } from "@codemirror/state";
import { searchKeymap, search, openSearchPanel } from "@codemirror/search";
import {
  defaultKeymap,
  history,
  historyKeymap,
  toggleComment,
} from "@codemirror/commands";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { useTheme } from "@/components/theme-provider";
import { useTranslation } from "react-i18next";
import { Pane } from "@/components/pane";
import { lintExtension } from "@/components/editor-lint/extension";
import { lintKind } from "@/components/editor-lint/lint-kind";
import type { Problem } from "@/components/editor-lint/problems";

export interface CodeEditorHandle {
  openSearchPanel: () => void;
}

interface CodeEditorProps {
  fileName: string;
  /** The full path, when the checks for mistakes depend on the folder. */
  filePath?: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  fontSize?: number;
  /** Puts the cursor on this line and scrolls to it, once per lineNonce. */
  line?: number;
  lineNonce?: number;
}

export function getLanguageExtension(filename: string) {
  const ext = filename.split(".").pop()?.toLowerCase() || "";
  const baseName = filename.toLowerCase();

  if (["dockerfile", "makefile", "rakefile", "gemfile"].includes(baseName)) {
    return loadLanguage(baseName as LanguageName);
  }

  const langMap: Record<string, string> = {
    js: "javascript",
    jsx: "jsx",
    ts: "typescript",
    tsx: "tsx",
    py: "python",
    java: "java",
    cpp: "cpp",
    c: "c",
    cs: "csharp",
    php: "php",
    rb: "ruby",
    go: "go",
    rs: "rust",
    html: "html",
    css: "css",
    scss: "sass",
    less: "less",
    json: "json",
    xml: "xml",
    yaml: "yaml",
    yml: "yaml",
    toml: "toml",
    sql: "sql",
    sh: "shell",
    bash: "shell",
    zsh: "shell",
    vue: "vue",
    svelte: "svelte",
    md: "markdown",
    conf: "shell",
    ini: "properties",
  };

  const language = langMap[ext];
  return language ? loadLanguage(language as LanguageName) : null;
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(
  function CodeEditor(
    {
      fileName,
      filePath,
      value,
      placeholder,
      onChange,
      onFocus,
      onBlur,
      fontSize = 14,
      line,
      lineNonce,
    },
    ref,
  ) {
    const editorRef = useRef<{ view?: EditorView } | null>(null);
    const [view, setView] = useState<EditorView | null>(null);
    const shown = useRef<string | null>(null);
    useEffect(() => {
      const wanted = `${lineNonce}:${line}`;
      // The text can arrive after the editor does.
      if (!view || !line || shown.current === wanted) return;
      if (line > view.state.doc.lines) return;
      shown.current = wanted;
      const at = view.state.doc.line(line);
      view.dispatch({
        selection: { anchor: at.from, head: at.to },
        effects: EditorView.scrollIntoView(at.from, { y: "center" }),
      });
    }, [view, value, line, lineNonce]);
    const { mode } = useTheme();
    const { t } = useTranslation();
    const kind = lintKind(filePath ?? fileName);
    const [problems, setProblems] = useState<(Problem & { message: string })[]>(
      [],
    );
    useEffect(() => setProblems([]), [fileName, kind]);
    const translate = useRef(t);
    translate.current = t;
    const showProblem = (problem: Problem) => {
      view?.dispatch({
        selection: { anchor: Math.min(problem.from, view.state.doc.length) },
        scrollIntoView: true,
      });
      view?.focus();
    };

    const extensions = useMemo(() => {
      const languageExtension = getLanguageExtension(fileName);

      return [
        ...(languageExtension ? [languageExtension] : []),
        ...(kind
          ? [
              lintExtension(
                kind,
                (problem) =>
                  problem.key
                    ? translate.current(`editorLint.${problem.key}`)
                    : problem.text,
                setProblems,
              ),
            ]
          : []),
        history(),
        search(),
        autocompletion(),
        keymap.of([
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...completionKeymap,
          {
            key: "Mod-/",
            run: toggleComment,
            preventDefault: true,
          },
          {
            key: "Mod-h",
            run: () => false,
            preventDefault: true,
          },
        ]),
        // One Dark's own #282c34 would clash with the app around it.
        Prec.highest(
          EditorView.theme({
            "&": { backgroundColor: "var(--tmx-content)" },
            ".cm-gutters": {
              backgroundColor: "var(--tmx-content)",
              borderRight: "var(--tmx-line-width) solid var(--tmx-line)",
            },
            // See-through, so a selection on the current line still shows.
            ".cm-activeLine": {
              backgroundColor: "var(--tmx-hover)",
            },
            "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
              {
                backgroundColor: "var(--tmx-selected)",
              },
            ".cm-activeLineGutter": { backgroundColor: "var(--tmx-hover)" },
            ".cm-panels": { backgroundColor: "var(--tmx-content)" },
          }),
        ),
        EditorView.theme({
          "&": {
            height: "100%",
            fontSize: `${fontSize}px`,
          },
          ".cm-scroller": {
            overflow: "auto",
            scrollbarWidth: "thin",
            scrollbarColor: "var(--tmx-scrollbar) transparent",
          },
          ".cm-editor": {
            height: "100%",
          },
        }),
      ];
    }, [fileName, fontSize, kind]);

    useImperativeHandle(
      ref,
      () => ({
        openSearchPanel: () => {
          const view = editorRef.current?.view;
          if (view) {
            openSearchPanel(view);
          }
        },
      }),
      [],
    );

    const editor = (
      <CodeMirror
        ref={editorRef}
        onCreateEditor={setView}
        value={value}
        onChange={onChange}
        onFocus={onFocus}
        onBlur={onBlur}
        extensions={extensions}
        theme={mode === "dark" ? oneDark : "light"}
        placeholder={placeholder}
        className="h-full"
        basicSetup={{
          lineNumbers: true,
          foldGutter: true,
          dropCursor: false,
          allowMultipleSelections: false,
          indentOnInput: true,
          bracketMatching: true,
          closeBrackets: true,
          autocompletion: true,
          highlightSelectionMatches: false,
        }}
      />
    );
    if (!kind) return editor;
    const first = problems[0];
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="min-h-0 flex-1">{editor}</div>
        {first && (
          <Pane edge="top" className="shrink-0">
            <button
              type="button"
              className="flex w-full items-center gap-2 px-3 py-1 text-start text-small text-error hover:bg-hover"
              onClick={() => showProblem(first)}
            >
              <span className="min-w-0 flex-1">
                {t("editorLint.atLine", {
                  line: first.line,
                  message: first.message,
                })}
              </span>
              {problems.length > 1 && (
                <span className="shrink-0 text-fg-dim">
                  {t("editorLint.more", { total: problems.length - 1 })}
                </span>
              )}
            </button>
          </Pane>
        )}
      </div>
    );
  },
);
