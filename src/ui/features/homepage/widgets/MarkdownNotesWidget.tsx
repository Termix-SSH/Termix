import { useTranslation } from "@/app-api";
import { useState, type ReactNode } from "react";
import { FileIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import type { MarkdownNotesConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { WidgetTitle } from "@/components/widget-title";

/** Bold, italic and code. The text itself is never read as HTML. */
function inlineFormat(text: string): ReactNode {
  const match = /\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`/.exec(text);
  if (!match) return text;
  const [whole, bold, italic, code] = match;
  return (
    <>
      {text.slice(0, match.index)}
      {bold !== undefined ? (
        <strong>{inlineFormat(bold)}</strong>
      ) : italic !== undefined ? (
        <em>{inlineFormat(italic)}</em>
      ) : (
        <code translate="no" className="font-mono text-small">
          {code}
        </code>
      )}
      {inlineFormat(text.slice(match.index + whole.length))}
    </>
  );
}

function MarkdownLine({ line }: { line: string }) {
  if (line.startsWith("### "))
    return (
      <h3 className="text-small font-strong mt-2 text-fg">{line.slice(4)}</h3>
    );
  if (line.startsWith("## "))
    return (
      <h2 className="text-normal font-strong mt-2 text-fg">{line.slice(3)}</h2>
    );
  if (line.startsWith("# "))
    return (
      <h1 className="text-medium font-strong mt-2 text-fg">{line.slice(2)}</h1>
    );
  if (line.startsWith("- "))
    return (
      <li className="text-small ms-3 list-disc text-fg">
        {inlineFormat(line.slice(2))}
      </li>
    );
  if (/^\d+\. /.test(line))
    return (
      <li className="text-small ms-3 list-decimal text-fg">
        {inlineFormat(line.replace(/^\d+\. /, ""))}
      </li>
    );
  if (line.trim() === "") return <br />;
  return <p className="text-small text-fg">{inlineFormat(line)}</p>;
}

function MarkdownNotesWidget({
  widget,
  config,
  isReadOnly,
  onConfigUpdate,
}: WidgetComponentProps<MarkdownNotesConfig>) {
  const { t } = useTranslation();
  const { content, backgroundColor, renderMarkdown: doRender } = config;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);

  // The note may have changed in the settings dialog since it was last typed.
  const startEdit = () => {
    if (isReadOnly) return;
    setDraft(content);
    setEditing(true);
  };

  const commitEdit = () => {
    setEditing(false);
    if (draft === content) return;
    onConfigUpdate?.({ ...config, content: draft } as unknown as Record<
      string,
      unknown
    >);
  };

  return (
    <div
      className="flex flex-col w-full h-full overflow-hidden"
      style={backgroundColor ? { background: backgroundColor } : undefined}
    >
      <WidgetTitle title={widget.title} icon={<FileIcon size={12} />} />
      <div className="flex-1 overflow-auto p-2 relative">
        {editing ? (
          <textarea
            aria-label={t("homepage.content")}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitEdit}
            onMouseDown={(e) => e.stopPropagation()}
            className="w-full h-full bg-transparent text-small text-fg resize-none outline-none border-none"
            style={{ minHeight: "100%" }}
          />
        ) : (
          <div
            role={isReadOnly ? undefined : "group"}
            tabIndex={isReadOnly ? undefined : 0}
            aria-label={isReadOnly ? undefined : t("homepage.editNote")}
            className="h-full text-small cursor-text"
            onDoubleClick={startEdit}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              startEdit();
            }}
          >
            {!content ? (
              <span className="text-fg-dim italic">
                {t("homepage.emptyNote")}
              </span>
            ) : doRender ? (
              content
                .split("\n")
                .map((line, index) => <MarkdownLine key={index} line={line} />)
            ) : (
              <pre
                translate="no"
                className="text-small text-fg whitespace-pre-wrap break-words font-ui"
              >
                {content}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

registerWidget<MarkdownNotesConfig>({
  id: "markdown_notes",
  name: "Markdown Notes",
  description: "Notes with optional Markdown rendering and inline editing",
  category: "info",
  icon: <FileIcon size={16} />,
  defaultConfig: { content: "", renderMarkdown: true },
  defaultSize: { w: GRID_SIZE * 10, h: GRID_SIZE * 8 },
  minSize: { w: GRID_SIZE * 3, h: GRID_SIZE * 3 },
  component: MarkdownNotesWidget,
});
