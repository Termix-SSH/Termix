import { kit } from "@/components/kit-looks";
/**
 * The count a rail item shows on its icon. Each badge is its own component so
 * the item's useBadge hook runs once per render of a stable element.
 */
export function RailBadge({
  useBadge,
  className = "",
}: {
  useBadge: () => number | null | undefined;
  className?: string;
}) {
  const count = useBadge();
  if (!count || count <= 0) return null;
  return (
    <span
      className={`absolute min-w-icon h-4 px-1 rounded-pill text-small font-strong text-center text-selected-fg tabular-nums ${kit.selected} ${className}`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
