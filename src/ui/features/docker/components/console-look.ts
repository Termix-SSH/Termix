import { useEffect, useState } from "react";
import { invokeAction, type PluginHostRecord } from "@/app-api";

/** What the SSH terminal's "terminal.resolveTheme" action answers. */
export interface ConsoleLook {
  colors: Record<string, string | undefined> & {
    background: string;
    foreground: string;
  };
  fontFamily: string;
  fontSize: number;
  cursorStyle: "block" | "underline" | "bar";
  cursorBlink: boolean;
  letterSpacing: number;
  lineHeight: number;
  scrollback: number;
}

/** A theme color as the browser resolves it, so the terminal can read it. */
function themeColor(token: string): string {
  if (typeof document === "undefined" || !document.body) return "";
  const probe = document.createElement("span");
  probe.style.color = `var(--tmx-${token})`;
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/** Theme colors, for when the SSH terminal plugin is off. */
export function fallbackConsoleLook(): ConsoleLook {
  const background = themeColor("content");
  const foreground = themeColor("fg");
  return {
    colors: {
      background,
      foreground,
      cursor: foreground,
      cursorAccent: background,
    },
    fontFamily: '"SF Mono", Consolas, "Liberation Mono", monospace',
    fontSize: 14,
    cursorStyle: "bar",
    cursorBlink: true,
    letterSpacing: 0,
    lineHeight: 1,
    scrollback: 10000,
  };
}

/** The look the SSH terminal uses on this host, or plain colors without it. */
export function useConsoleLook(
  host: PluginHostRecord | null | undefined,
  appTheme: string,
): ConsoleLook {
  const [look, setLook] = useState<ConsoleLook>(fallbackConsoleLook);
  // The terminal's settings live with the terminal, so it resolves them from
  // the host id.
  const hostId = host?.id;
  useEffect(() => {
    let active = true;
    invokeAction("terminal.resolveTheme", { hostId, appTheme })
      .then((resolved) => {
        if (active) setLook((resolved as ConsoleLook) ?? fallbackConsoleLook());
      })
      .catch(() => {
        if (active) setLook(fallbackConsoleLook());
      });
    return () => {
      active = false;
    };
  }, [hostId, appTheme]);

  return look;
}
