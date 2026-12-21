import { useState, useCallback } from "react";
import { FileIcon } from "@/components/icons";
import { registerWidget } from "./WidgetRegistry";
import type { MarkdownNotesConfig, WidgetComponentProps } from "../types.js";
import { GRID_SIZE } from "../types.js";
import { updateHomepageItem } from "../api.js";
import { WidgetTitle } from "@/lib/widget-title";

function renderMarkdown(src: string): string {
  return src
    .split("\n")
    .map((line) => {
      if (/^### /.test(line))
        return `<h3 class="text-small font-strong mt-2 text-fg">${esc(line.slice(4))}</h3>`;
      if (/^## /.test(line))
        return `<h2 class="text-normal font-strong mt-2 text-fg">${esc(line.slice(3))}</h2>`;
      if (/^# /.test(line))
        return `<h1 class="text-medium font-strong mt-2 text-fg">${esc(line.slice(2))}</h1>`;
      if (/^- /.test(line))
        return `<li class="text-small ml-3 list-disc text-fg">${inlineFormat(line.slice(2))}</li>`;
      if (/^\d+\. /.test(line))
        return `<li class="text-small ml-3 list-decimal text-fg">${inlineFormat(line.replace(/^\d+\. /, ""))}</li>`;
      if (line.trim() === "") return "<br/>";
      return `<p class="text-small text-fg">${inlineFormat(line)}</p>`;
    })
    .join("");
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function inlineFormat(s: string): string {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/`(.+?)`/g, '<code class="font-mono text-small">$1</code>');
}

function MarkdownNotesWidget({
  widget,
  config,
  isReadOnly,
  onConfigUpdate,
}: WidgetComponentProps<MarkdownNotesConfig>) {
  const { content, backgroundColor, renderMarkdown: doRender } = config;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);

  const commitEdit = useCallback(async () => {
    setEditing(false);
    if (draft === content) return;
    try {
      await updateHomepageItem(widget.id, {
        config: { ...config, content: draft } as unknown as Record<
          string,
          unknown
        >,
      });
      onConfigUpdate?.({ ...config, content: draft } as unknown as Record<
        string,
        unknown
      >);
    } catch {
      /* ignore */
    }
  }, [draft, content, widget.id, config, onConfigUpdate]);

  return (
    <div
      className="flex flex-col w-full h-full overflow-hidden"
      style={backgroundColor ? { background: backgroundColor } : undefined}
    >
      <WidgetTitle title={widget.title} icon={<FileIcon size={12} />} />
      <div className="flex-1 overflow-auto p-2 relative">
        {editing ? (
          <textarea
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitEdit}
            onMouseDown={(e) => e.stopPropagation()}
            className="w-full h-full bg-transparent text-small text-fg resize-none outline-none border-none"
            style={{ minHeight: "100%" }}
          />
        ) : doRender ? (
          <div
            className="text-small cursor-text"
            onDoubleClick={() => {
              if (!isReadOnly) setEditing(true);
            }}
            dangerouslySetInnerHTML={{ __html: renderMarkdown(content || "") }}
          />
        ) : (
          <pre
            className="text-small text-fg whitespace-pre-wrap break-words font-ui cursor-text"
            onDoubleClick={() => {
              if (!isReadOnly) setEditing(true);
            }}
          >
            {content}
          </pre>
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
