import { drawnThemeId } from "@/look/theme-registry";
import { resolveTermixThemeColors } from "./terminal-theme";
import { useTheme as useAppTheme } from "@/components/use-theme";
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
        <div>
          <span style={{ color: colors?.green }}>deploy@web-01</span>
          <span style={{ color: colors?.brightBlack }}>:</span>
          <span style={{ color: colors?.blue }}>~</span>
          <span style={{ color: colors?.brightBlack }}>$</span>
          <span> ls -la</span>
        </div>
        <div style={{ color: colors?.brightBlack }}>total 48</div>
        <div>
          <span style={{ color: colors?.cyan }}>drwxr-xr-x</span>
          <span style={{ color: colors?.brightBlack }}>
            {" "}
            5 deploy deploy 4096 May 1 09:12{" "}
          </span>
          <span style={{ color: colors?.blue }}>.</span>
        </div>
        <div>
          <span style={{ color: colors?.cyan }}>drwxr-xr-x</span>
          <span style={{ color: colors?.brightBlack }}>
            {" "}
            3 root root 4096 Apr 15 18:44{" "}
          </span>
          <span style={{ color: colors?.blue }}>..</span>
        </div>
        <div>
          <span style={{ color: colors?.cyan }}>-rw-r--r--</span>
          <span style={{ color: colors?.brightBlack }}>
            {" "}
            1 deploy deploy 220 Apr 15 18:44{" "}
          </span>
          <span>.bash_logout</span>
        </div>
        <div>
          <span style={{ color: colors?.cyan }}>-rwxr-xr-x</span>
          <span style={{ color: colors?.brightBlack }}>
            {" "}
            1 deploy deploy 8192 May 1 08:55{" "}
          </span>
          <span style={{ color: colors?.green }}>deploy.sh</span>
        </div>
        <div className="flex items-center gap-1 mt-0">
          <span style={{ color: colors?.green }}>deploy@web-01</span>
          <span style={{ color: colors?.brightBlack }}>:</span>
          <span style={{ color: colors?.blue }}>~</span>
          <span style={{ color: colors?.brightBlack }}>$</span>
          <span> </span>
          <span
            className="inline-block"
            data-motion=""
            style={{
              width: cursorStyle === "block" ? "1ch" : "var(--tmx-line-width)",
              height:
                cursorStyle === "underline"
                  ? "var(--tmx-line-width)"
                  : `${fontSize}px`,
              background:
                colors?.cursor || colors?.foreground || "currentColor",
              animation: cursorBlink
                ? "termPreviewBlink 1s step-end infinite"
                : "none",
              verticalAlign:
                cursorStyle === "underline" ? "bottom" : "text-bottom",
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
