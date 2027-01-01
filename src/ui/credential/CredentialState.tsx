import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/status";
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
    <span className="flex min-w-0 flex-wrap gap-1">
      {items.map((item) => (
        <span key={item.id} title={t(item.hintKey, { count: item.count ?? 0 })}>
          {plain ? (
            <span className={item.tone === "bad" ? "text-error" : "text-warn"}>
              {t(item.labelKey)}
            </span>
          ) : (
            <StatusBadge tone={item.tone}>{t(item.labelKey)}</StatusBadge>
          )}
        </span>
      ))}
    </span>
  );
}
