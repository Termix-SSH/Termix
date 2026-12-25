import { useTranslation } from "react-i18next";
import type { TagColor } from "@/theme/tag-colors";
import { cn } from "@/lib/utils";
import { BookmarkFillIcon } from "./icons";

/** The mark of a colored host, the same in the tree, a tab and the tool row. */
export function ColorMark({
  color,
  decorative = false,
  className,
}: {
  color: TagColor | null;
  /** The color is named in text right beside it. */
  decorative?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!color) return null;
  const label = t("nav.colorMark", { color: t(`nav.colors.${color.id}`) });
  return (
    <span
      className={cn("inline-flex shrink-0 items-center", className)}
      title={decorative ? undefined : label}
      data-color={color.id}
      style={{ color: color.css }}
    >
      <BookmarkFillIcon aria-hidden className="size-3" />
      {!decorative && <span className="sr-only">{label}</span>}
    </span>
  );
}
