import type { CSSProperties } from "react";

/** A plugin's color, mixed with the theme so it reads on light and dark. */
export function pluginColorStyle(
  color: string | undefined,
  variant: "outline" | "filled" | "icon" | "text" = "outline",
): CSSProperties | undefined {
  if (!color) return undefined;
  if (variant === "filled") {
    return {
      backgroundColor: `color-mix(in oklab, ${color} 85%, var(--tmx-fg))`,
      borderColor: "transparent",
      color: "var(--tmx-content)",
    };
  }
  const text = `color-mix(in oklab, ${color} 75%, var(--tmx-fg))`;
  if (variant === "text" || variant === "icon") return { color: text };
  return {
    color: text,
    borderColor: `color-mix(in oklab, ${color} 45%, transparent)`,
    backgroundColor: `color-mix(in oklab, ${color} 12%, transparent)`,
  };
}
