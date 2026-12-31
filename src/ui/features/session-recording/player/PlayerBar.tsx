import { useState, type ReactNode } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { CopyIcon, SearchIcon } from "@/components/icons";
import { useIsMobile } from "@/hooks/use-mobile";
import { NoteButtons, NoteMarks } from "./NoteControls";
import { PlayerControls } from "./PlayerControls";
import { PlayerSearch } from "./PlayerSearch";
import type { PlaybackState } from "./playback";
import type { OpenPlayer } from "./use-playback";
import type { RecordingNotesState } from "./use-recording-notes";
import { useRecordingSearch } from "./use-recording-search";

/** Everything under the screen: the controls, search and notes. */
export function PlayerBar({
  id,
  isTerminal,
  player,
  state,
  notes,
  notesOpen,
  fullscreen,
  onFullscreen,
  onCopyScreen,
}: {
  id: number;
  isTerminal: boolean;
  player: OpenPlayer | null;
  state: PlaybackState;
  /** Not there for a recording that takes no notes. */
  notes: RecordingNotesState | undefined;
  notesOpen: boolean;
  fullscreen: boolean;
  onFullscreen: () => void;
  onCopyScreen: () => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const found = useRecordingSearch(id, query);

  const search = isTerminal && (
    <PlayerSearch
      player={player}
      position={state.position}
      query={query}
      onQueryChange={setQuery}
      found={found}
      autoFocus={isMobile}
    />
  );

  let terminalButton: ReactNode = null;
  if (isTerminal) {
    terminalButton = isMobile ? (
      <IconButton
        label={t("player.search")}
        aria-pressed={searchOpen}
        onClick={() => setSearchOpen(!searchOpen)}
      >
        <SearchIcon />
      </IconButton>
    ) : (
      <IconButton label={t("player.copy")} onClick={onCopyScreen}>
        <CopyIcon />
      </IconButton>
    );
  }

  return (
    <>
      <PlayerControls
        player={player}
        state={state}
        matches={found.matches.map(({ at }) => at)}
        fullscreen={fullscreen}
        onFullscreen={onFullscreen}
        search={isMobile ? undefined : search}
        noteMarks={
          notes && <NoteMarks notes={notes} duration={player?.duration ?? 0} />
        }
      >
        {notes && (
          <NoteButtons notes={notes} listOpen={notesOpen} ready={!!player} />
        )}
        {terminalButton}
      </PlayerControls>
      {isMobile && searchOpen && isTerminal && (
        <div className="flex shrink-0 px-3 pb-2">{search}</div>
      )}
    </>
  );
}
