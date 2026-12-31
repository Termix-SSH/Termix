import type { CSSProperties } from "react";
import { drawnThemeId } from "@/look/theme-registry";
import { resolveTermixThemeColors } from "./terminal-theme";
import { useTheme as useAppTheme } from "@/look/use-theme";
import { resolveTerminalFontFamily } from "./terminal-themes";
import type { TerminalThemeColors } from "../../../../types/ssh-terminal/terminal-settings";

import { kit } from "@/components/kit-looks";
/**
 * A few lines of sample output in a terminal look. Also registered as the
 * "terminal.preview" component for other plugins' pickers.
 */
interface TerminalPreviewProps {
  theme: string;
  fontSize?: number;
  fontFamily?: string;
  cursorStyle?: "block" | "underline" | "bar";
  cursorBlink?: boolean;
  letterSpacing?: number;
  lineHeight?: number;
  customThemeColors?: TerminalThemeColors | null;
}

type CursorStyle = NonNullable<TerminalPreviewProps["cursorStyle"]>;
type Part = [text: string, color?: keyof TerminalThemeColors];

const PROMPT: Part[] = [
  ["deploy@web-01", "green"],
  [":", "brightBlack"],
  ["~", "blue"],
  ["$", "brightBlack"],
];
const SAMPLE: Part[][] = [
  [...PROMPT, [" ls -la"]],
  [["total 48", "brightBlack"]],
  [
    ["drwxr-xr-x", "cyan"],
    [" 5 deploy deploy 4096 May 1 09:12 ", "brightBlack"],
    [".", "blue"],
  ],
  [
    ["drwxr-xr-x", "cyan"],
    [" 3 root root 4096 Apr 15 18:44 ", "brightBlack"],
    ["..", "blue"],
  ],
  [
    ["-rw-r--r--", "cyan"],
    [" 1 deploy deploy 220 Apr 15 18:44 ", "brightBlack"],
    [".bash_logout"],
  ],
  [
    ["-rwxr-xr-x", "cyan"],
    [" 1 deploy deploy 8192 May 1 08:55 ", "brightBlack"],
    ["deploy.sh", "green"],
  ],
];

function Parts({
  line,
  colors,
}: {
  line: Part[];
  colors: TerminalThemeColors | null | undefined;
}) {
  return line.map(([text, color], index) => (
    <span key={index} style={color ? { color: colors?.[color] } : undefined}>
      {text}
    </span>
  ));
}

function cursorBox(style: CursorStyle, fontSize: number): CSSProperties {
  const line = "var(--tmx-line-width)";
  return {
    width: style === "block" ? "1ch" : line,
    height: style === "underline" ? line : `${fontSize}px`,
    verticalAlign: style === "underline" ? "bottom" : "text-bottom",
  };
}

export function TerminalPreview({
  theme = "termix",
  fontSize = 14,
  fontFamily = "Caskaydia Cove Nerd Font Mono",
  cursorStyle = "bar",
  cursorBlink = true,
  letterSpacing = 0,
  lineHeight = 1.0,
  customThemeColors,
}: TerminalPreviewProps) {
  const appTheme = drawnThemeId(useAppTheme());

  const colors = resolveTermixThemeColors(theme, appTheme, customThemeColors);
  const fontFallback = resolveTerminalFontFamily(fontFamily);

  return (
    <div dir="ltr" className={`overflow-hidden rounded-card ${kit.lineBox}`}>
      <div
        data-check-bg="skip"
        className="p-3"
        style={{
          fontSize: `${fontSize}px`,
          fontFamily: fontFallback,
          letterSpacing: `${letterSpacing}px`,
          lineHeight,
          background: colors?.background || "var(--tmx-content)",
          color: colors?.foreground || "var(--tmx-fg)",
        }}
      >
        {SAMPLE.map((line, row) => (
          <div key={row}>
            <Parts line={line} colors={colors} />
          </div>
        ))}
        <div className="flex items-center gap-1 mt-0">
          <Parts line={PROMPT} colors={colors} />
          <span> </span>
          <span
            className="inline-block"
            data-motion=""
            style={{
              ...cursorBox(cursorStyle, fontSize),
              background:
                colors?.cursor || colors?.foreground || "currentColor",
              animation: cursorBlink
                ? "termPreviewBlink 1s step-end infinite"
                : "none",
            }}
          />
        </div>
      </div>
      <style>{`
        @keyframes termPreviewBlink {
          0%, 49% { opacity: 1; }
          50%, 100% { opacity: 0; }
        }
      `}</style>
    </div>
  );
}
