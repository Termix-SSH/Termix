import type { FontSizeId } from "@/types/ui-types";
import { desktopBridge } from "@/lib/desktop-bridge";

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
