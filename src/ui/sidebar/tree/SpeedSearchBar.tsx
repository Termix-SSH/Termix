import { useTranslation } from "@/app-api";
import { kit } from "@/components/kit-looks";
import type { useHostSpeedSearch } from "./hooks/useHostSpeedSearch";

/** What was typed over the tree, and which match of how many it is on. */
export function SpeedSearchBar({
  search,
  matches,
}: {
  search: ReturnType<typeof useHostSpeedSearch>;
  matches: number;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={`flex items-center gap-2 px-3 py-2 ${kit.frame} ${kit.lineBottom}`}
    >
      <input
        ref={search.inputRef}
        type="search"
        aria-label={t("hosts.speedSearch")}
        placeholder={t("hosts.speedSearch")}
        value={search.text}
        onChange={(event) => search.change(event.target.value)}
        // A text field keeps its own menu, not the sidebar's.
        onContextMenu={(event) => event.stopPropagation()}
        className="min-w-0 flex-1 bg-transparent text-normal outline-none"
      />
      <span role="status" className="text-small text-fg-dim">
        {matches ? Math.min(search.index + 1, matches) : 0} / {matches}
      </span>
    </div>
  );
}
