import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/status";
import { type Attention } from "./credential-attention";

export function AttentionBadges({ items }: { items: Attention[] }) {
  const { t } = useTranslation();
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {items.map((item) => (
        <span key={item.id} title={t(item.hintKey, { count: item.count ?? 0 })}>
          <StatusBadge tone={item.tone}>{t(item.labelKey)}</StatusBadge>
        </span>
      ))}
    </span>
  );
}
