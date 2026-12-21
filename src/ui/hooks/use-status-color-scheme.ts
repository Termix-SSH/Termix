import { useState, useEffect } from "react";
import type { StatusColorScheme } from "@/types/host-sidebar-preferences";
import { kit } from "@/components/kit-looks";
const PREFS_KEY = "hostSidebarPreferences";
const PREFS_EVENT = "hostSidebarPreferencesChanged";

/**
 * Reads the scheme straight off the sidebar preferences cache that
 * useHostSidebarPreferences writes, so the toggle in Customize Sidebar takes
 * effect without a reload. Exported for imperative callers that build markup
 * outside React (the topology SVG).
 */
export function readStatusColorScheme(): StatusColorScheme {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return "accent";
    const parsed = JSON.parse(raw) as {
      display?: { statusColorScheme?: string };
    };
    return parsed?.display?.statusColorScheme === "status"
      ? "status"
      : "accent";
  } catch {
    return "accent";
  }
}

export function useStatusColorScheme(): StatusColorScheme {
  const [scheme, setScheme] = useState<StatusColorScheme>(
    readStatusColorScheme,
  );

  useEffect(() => {
    const handler = () => setScheme(readStatusColorScheme());
    handler();
    window.addEventListener(PREFS_EVENT, handler);
    window.addEventListener("storage", handler);
    return () => {
      window.removeEventListener(PREFS_EVENT, handler);
      window.removeEventListener("storage", handler);
    };
  }, []);

  return scheme;
}

/** Returns Tailwind class names for a status dot/stripe. */
export function getStatusClasses(
  status: boolean | "online" | "offline" | "unknown",
  scheme: StatusColorScheme,
  variant: "dot" | "stripe" | "badge",
  loading = false,
): string {
  const online = status === true || status === "online";
  if (loading || status === "unknown") {
    if (scheme === "status") {
      if (variant === "dot") return kit.warnFill;
      if (variant === "stripe") return kit.warnFill;
      return `text-warn ${kit.lineColor}`;
    }
    if (variant === "dot") return kit.dimFill;
    if (variant === "stripe") return kit.dimFill;
    return `text-fg-dim ${kit.hoverFill} ${kit.lineColor}`;
  }
  if (scheme === "status") {
    if (variant === "dot") return online ? kit.okFill : kit.errorFill;
    if (variant === "stripe") return online ? kit.okFill : kit.errorFill;
    // badge
    return online ? `text-ok ${kit.lineColor}` : `text-error ${kit.errorColor}`;
  }
  // accent scheme
  if (variant === "dot") return online ? kit.accentFill : kit.dimFill;
  // Offline keeps a faint neutral line rather than nothing, so the stripe
  // column stays visible instead of blending into the background.
  if (variant === "stripe") return online ? kit.accentFill : kit.dimFill;
  // badge
  return online
    ? `text-accent ${kit.selected} ${kit.pickedColor}`
    : `text-fg-dim ${kit.hoverFill} ${kit.lineColor}`;
}
