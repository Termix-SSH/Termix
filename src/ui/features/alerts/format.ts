import { ANNOUNCEMENT_SOURCE } from "../../../types/alerts/types.js";

export function sourceLabel(
  source: string,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (source === ANNOUNCEMENT_SOURCE) return t("inbox.sourceTermix");
  return source
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
