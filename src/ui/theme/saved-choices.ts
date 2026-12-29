import { setAccent } from "@/theme/accent";
import type { FontSizeId, UiFontId } from "@/types/ui-types";
import { desktopBridge } from "@/lib/desktop-bridge";

/** Shows a saved accent color over the theme (Settings, Look). */
export function applyAccentColor(colorValue: string | null) {
  setAccent(colorValue);
}

export const FONT_SIZES: { id: FontSizeId; label: string }[] = [
  { id: "xs", label: "XS" },
  { id: "sm", label: "Small" },
  { id: "md", label: "Normal" },
  { id: "lg", label: "Large" },
  { id: "xl", label: "XL" },
];

export function normalizeFontSize(id: string | null): FontSizeId {
  if (id === "small") return "sm";
  if (id === "large") return "lg";
  return FONT_SIZES.find((size) => size.id === id)?.id ?? "md";
}

export function applyFontSize(id: string) {
  const root = document.documentElement;
  const size = normalizeFontSize(id);
  root.classList.remove("fs-xs", "fs-sm", "fs-md", "fs-lg", "fs-xl");
  root.classList.add(`fs-${size}`);
  localStorage.setItem("termix-font-size", size);

  // Every length is in rem, so the root size scales the whole interface. An
  // earlier desktop build zoomed the window instead; undo that if it did.
  desktopBridge()?.setZoomFactor?.(1);
}

const UI_FONTS: { id: UiFontId; label: string; family: string }[] = [
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    family: '"JetBrains Mono Variable", monospace',
  },
  {
    id: "system-sans",
    label: "System Sans",
    family: "ui-sans-serif, system-ui, sans-serif",
  },
  {
    id: "fira-code",
    label: "Fira Code",
    family: '"Fira Code", monospace',
  },
  {
    id: "source-code-pro",
    label: "Source Code Pro",
    family: '"Source Code Pro", monospace',
  },
  {
    id: "caskaydia-cove",
    label: "Caskaydia Cove",
    family: '"Caskaydia Cove Nerd Font Mono", monospace',
  },
];

/**
 * The interface font comes from the theme since 27.1. The choice is still
 * kept for the theme editor to carry over; the page is not changed.
 */
export function applyUiFont(id: UiFontId) {
  const font = UI_FONTS.find((candidate) => candidate.id === id) ?? UI_FONTS[0];
  document.documentElement.style.removeProperty("--font-ui");
  localStorage.setItem("termix-ui-font", font.id);
}
