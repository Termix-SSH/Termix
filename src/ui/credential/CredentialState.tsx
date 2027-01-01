import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/status";
import { cn } from "@/lib/utils";
import { type Attention } from "./credential-attention";

export function AttentionBadges({
  items,
  plain,
}: {
  items: Attention[];
  /** Colored words for a line too low to hold a badge. */
  plain?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <span className={`flex min-w-0 ${plain ? "gap-2" : "flex-wrap gap-1"}`}>
      {items.map((item) => (
        <span
          key={item.id}
          className={
            plain
              ? cn(
                  "min-w-0 truncate",
                  item.tone === "bad" ? "text-error" : "text-warn",
                )
              : undefined
          }
          title={t(item.hintKey, { count: item.count ?? 0 })}
        >
          {plain ? (
            t(item.labelKey)
          ) : (
            <StatusBadge tone={item.tone}>{t(item.labelKey)}</StatusBadge>
          )}
        </span>
      ))}
    </span>
  );
}
