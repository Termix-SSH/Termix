import { useTranslation } from "@/app-api";
import { ChevronDownIcon, ChevronRightIcon } from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { cn } from "@/lib/utils";

/** The name in front of a group's tabs. It folds them away and back. */
export function GroupChip({
  name,
  count,
  folded,
  onToggle,
}: {
  name: string;
  count: number;
  folded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const Chevron = folded ? ChevronRightIcon : ChevronDownIcon;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={false}
      aria-expanded={!folded}
      aria-label={t("nav.groupTabs", { name, count })}
      title={name}
      onClick={onToggle}
      className={cn(
        "flex h-control shrink-0 items-center gap-1 self-center rounded-control px-2 text-small text-fg pointer-coarse:h-touch",
        kit.groupFill,
        kit.hover,
        kit.focusRing,
      )}
    >
      <Chevron aria-hidden className="size-3 shrink-0 text-fg-dim" />
      <span className="max-w-tab truncate">{name}</span>
      {folded && <span className="tabular-nums text-fg-dim">{count}</span>}
    </button>
  );
}
