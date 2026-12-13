import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** The token scale names from theme.css, so merges know what they are. */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["small", "normal", "medium", "large", "title"],
      radius: ["control", "card", "pane", "pill"],
      shadow: ["menu", "dialog"],
      font: ["ui", "mono"],
      "font-weight": ["strong"],
      spacing: [
        "tab-bar",
        "tool-row",
        "action-row",
        "table-head",
        "row",
        "control",
        "status-bar",
        "sidebar",
        "side-list",
        "list",
        "icon",
        "touch",
        "form-label",
        "form-width",
        "dialog",
        "menu",
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
