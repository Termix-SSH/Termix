import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/icons";
import { SearchBox } from "@/components/search-box";
import type { OpenPlayer } from "./use-playback";
import type { useRecordingSearch } from "./use-recording-search";

/** Find text in a terminal recording and walk through the matches. */
export function PlayerSearch({
  player,
  position,
  query,
  onQueryChange,
  found,
  autoFocus,
}: {
  player: OpenPlayer | null;
  /** Milliseconds. */
  position: number;
  query: string;
  onQueryChange: (query: string) => void;
  found: ReturnType<typeof useRecordingSearch>;
  autoFocus: boolean;
}) {
  const { t } = useTranslation();

  const goToMatch = async (direction: 1 | -1) => {
    const playback = player?.playback;
    if (!playback || found.matches.length === 0) return;
    const now = position / 1000;
    const times = found.matches.map(({ at }) => at);
    // A little room, so the match that is shown now counts as passed.
    const next =
      direction > 0
        ? (times.find((at) => at > now + 0.05) ?? times[0])
        : (times.filter((at) => at < now - 0.05).pop() ??
          times[times.length - 1]);
    playback.pause();
    await playback.seek(next * 1000);
    player?.terminal?.highlight(found.text);
  };

  const count = () => {
    if (found.searching) return "";
    if (found.failed) return t("player.searchFailed");
    const key = found.more ? "player.foundMore" : "player.found";
    return t(key, { count: found.matches.length });
  };

  return (
    <span className="flex min-w-0 items-center gap-1">
      <SearchBox
        value={query}
        onChange={(value) => {
          onQueryChange(value);
          if (!value) player?.terminal?.highlight("");
        }}
        placeholder={t("player.search")}
        onEnter={() => void goToMatch(1)}
        autoFocus={autoFocus}
      />
      {query.trim() && (
        <span
          role="status"
          className="shrink-0 whitespace-nowrap text-small tabular-nums text-fg-dim"
        >
          {count()}
        </span>
      )}
      <IconButton
        label={t("player.previousMatch")}
        disabled={found.matches.length === 0}
        onClick={() => void goToMatch(-1)}
      >
        <ChevronUpIcon />
      </IconButton>
      <IconButton
        label={t("player.nextMatch")}
        disabled={found.matches.length === 0}
        onClick={() => void goToMatch(1)}
      >
        <ChevronDownIcon />
      </IconButton>
    </span>
  );
}
