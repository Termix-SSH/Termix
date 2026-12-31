import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import {
  FoldIcon,
  PauseIcon,
  PlayIcon,
  ScreenFullIcon,
  ScreenNormalIcon,
  SyncIcon,
} from "@/components/icons";
import { Pane } from "@/components/pane";
import { ToolbarSelect } from "@/components/panel-layout";
import { Slider } from "@/components/slider";
import { useIsMobile } from "@/hooks/use-mobile";
import { clock } from "../format";
import type { PlaybackState } from "./playback";
import { saveChoices, type OpenPlayer } from "./use-playback";

const SPEEDS = [0.5, 1, 2, 4, 8, 16];
/** More marks than this on one bar can't be told apart. */
const MARKS = 200;

/** The bar under a recording: where it is, and how it plays. */
export function PlayerControls({
  player,
  state,
  matches,
  fullscreen,
  onFullscreen,
  search,
  noteMarks,
  children,
}: {
  player: OpenPlayer | null;
  state: PlaybackState;
  /** Times to mark on the seek bar, in seconds. */
  matches: number[];
  fullscreen: boolean;
  onFullscreen: () => void;
  search?: ReactNode;
  /** A row of its own over the seek bar. */
  noteMarks?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [dragged, setDragged] = useState<number | null>(null);
  const duration = player?.duration ?? 0;
  const position = dragged ?? state.position;

  const marks = useMemo(
    () =>
      duration > 0
        ? [
            ...new Set(
              matches.map((at) =>
                Math.min(MARKS, Math.round(((at * 1000) / duration) * MARKS)),
              ),
            ),
          ].map((place) => place / MARKS)
        : [],
    [matches, duration],
  );

  const change = (choice: { speed?: number; skipIdle?: boolean }) => {
    if (choice.speed) player?.playback.setSpeed(choice.speed);
    if (choice.skipIdle !== undefined) {
      player?.playback.setSkipIdle(choice.skipIdle);
    }
    saveChoices({ speed: state.speed, skipIdle: state.skipIdle, ...choice });
  };

  const [PlayGlyph, playLabel] = state.playing
    ? [PauseIcon, t("player.pause")]
    : state.ended
      ? [SyncIcon, t("player.again")]
      : [PlayIcon, t("player.play")];

  return (
    <Pane
      // Media controls read left to right in every language.
      dir="ltr"
      edge="top"
      className="flex shrink-0 flex-col gap-1 px-3 py-1"
    >
      {noteMarks}
      <Slider
        aria-label={t("player.position")}
        dir="ltr"
        disabled={!player}
        min={0}
        max={Math.max(duration, 1)}
        step={100}
        value={[Math.min(position, duration)]}
        marks={marks}
        onValueChange={([value]) => {
          setDragged(value);
          void player?.playback.seek(value);
        }}
        onValueCommit={() => setDragged(null)}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <IconButton
          label={playLabel}
          disabled={!player}
          onClick={() => player?.playback.toggle()}
        >
          <PlayGlyph />
        </IconButton>
        <span className="shrink-0 px-1 text-normal tabular-nums text-fg-dim">
          {clock(position)} / {clock(duration)}
        </span>
        <ToolbarSelect
          label={t("player.speed")}
          value={String(state.speed)}
          onChange={(value) => change({ speed: Number(value) })}
          options={SPEEDS.map((speed) => ({
            value: String(speed),
            label: `${speed}x`,
          }))}
        />
        {isMobile ? (
          <IconButton
            label={t("player.skipIdle")}
            aria-pressed={state.skipIdle}
            onClick={() => change({ skipIdle: !state.skipIdle })}
          >
            <FoldIcon className="rotate-90" />
          </IconButton>
        ) : (
          <Button
            variant="ghost"
            aria-pressed={state.skipIdle}
            onClick={() => change({ skipIdle: !state.skipIdle })}
          >
            {t("player.skipIdle")}
          </Button>
        )}
        <span className="flex-1" />
        {search}
        {children}
        <IconButton
          label={t(fullscreen ? "player.exitFull" : "player.full")}
          onClick={onFullscreen}
        >
          {fullscreen ? <ScreenNormalIcon /> : <ScreenFullIcon />}
        </IconButton>
      </div>
    </Pane>
  );
}
