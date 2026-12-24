import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { oneDark as syntaxTheme } from "react-syntax-highlighter/dist/esm/styles/prism";
import { shortcutKey } from "../lib/shortcut-key";

import { kit } from "@/components/kit-looks";
interface MarkdownRendererProps {
  content: string;
  compact?: boolean;
}

export function MarkdownRenderer({
  content,
  compact = false,
}: MarkdownRendererProps) {
  const h1Class = compact
    ? `text-title font-strong mb-4 mt-6 text-fg pb-2 ${kit.lineBottom}`
    : `text-title font-strong mb-6 mt-6 text-fg pb-2 ${kit.lineBottom}`;
  const h2Class = compact
    ? `text-title font-strong mb-3 mt-4 text-fg pb-1 ${kit.lineBottom}`
    : `text-title font-strong mb-4 mt-6 text-fg pb-1 ${kit.lineBottom}`;
  const h3Class = compact
    ? "text-large font-strong mb-2 mt-4 text-fg"
    : "text-title font-strong mb-3 mt-4 text-fg";
  const h4Class = compact
    ? "text-medium font-strong mb-2 mt-3 text-fg"
    : "text-large font-strong mb-2 mt-3 text-fg";
  const pClass = compact ? "mb-3 text-fg" : "mb-4 text-fg";
  const listClass = compact ? "mb-3 ms-4 text-fg" : "mb-4 ms-6 text-fg";
  const quoteClass = compact
    ? `ps-3 mb-3 italic text-fg-dim py-1 ${kit.hoverFill} ${kit.lineStart}`
    : `ps-4 mb-4 italic text-fg-dim py-2 ${kit.hoverFill} ${kit.lineStart}`;
  const tableWrapClass = compact
    ? "mb-3 overflow-x-auto thin-scrollbar"
    : "mb-4 overflow-x-auto thin-scrollbar";
  const tableClass = compact
    ? `min-w-full text-normal ${kit.lineBox}`
    : `min-w-full ${kit.lineBox}`;
  const thClass = compact
    ? "px-3 py-2 text-start font-strong text-fg"
    : "px-4 py-2 text-start font-strong text-fg";
  const tdClass = compact ? "px-3 py-2 text-fg" : "px-4 py-2 text-fg";

  return (
    <div
      className="select-text"
      tabIndex={0}
      onKeyDown={(event) => {
        // Keep native text copying out of the file grid's global shortcuts.
        if (
          (event.ctrlKey || event.metaKey) &&
          shortcutKey(event).toLowerCase() === "c"
        )
          event.stopPropagation();
      }}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ className, children, node: _node, ...props }) {
            const match = /language-(\w+)/.exec(className || "");
            // v9 removed the `inline` flag; a fenced block always carries a
            // language- class, an inline span never does.
            const inline = !className;
            return !inline && match ? (
              <SyntaxHighlighter
                style={syntaxTheme}
                language={match[1]}
                PreTag="div"
                {...props}
              >
                {String(children).replace(/\n$/, "")}
              </SyntaxHighlighter>
            ) : (
              <code
                translate="no"
                className={`px-1 py-0 rounded-control text-normal font-mono ${kit.hoverFill}`}
                {...props}
              >
                {children}
              </code>
            );
          },
          h1: ({ children }) => <h1 className={h1Class}>{children}</h1>,
          h2: ({ children }) => <h2 className={h2Class}>{children}</h2>,
          h3: ({ children }) => <h3 className={h3Class}>{children}</h3>,
          h4: ({ children }) => <h4 className={h4Class}>{children}</h4>,
          p: ({ children }) => <p className={pClass}>{children}</p>,
          ul: ({ children }) => (
            <ul className={`${listClass} list-disc`}>{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className={`${listClass} list-decimal`}>{children}</ol>
          ),
          li: ({ children }) => <li className="mb-1 text-fg">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className={quoteClass}>{children}</blockquote>
          ),
          table: ({ children }) => (
            <div className={tableWrapClass}>
              <table className={tableClass}>{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className={kit.hoverFill}>{children}</thead>
          ),
          tbody: ({ children }) => <tbody>{children}</tbody>,
          tr: ({ children }) => <tr className={kit.lineBottom}>{children}</tr>,
          th: ({ children }) => <th className={thClass}>{children}</th>,
          td: ({ children }) => <td className={tdClass}>{children}</td>,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-link hover:text-link underline"
            >
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
