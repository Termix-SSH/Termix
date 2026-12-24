import { formatDateTime } from "@/lib/format";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { Badge } from "@/components/badge";
import { Button, IconButton } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { EmptyState } from "@/components/empty-state";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  DeviceCameraVideoIcon,
  DownloadIcon,
  SearchIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { Pane } from "@/components/pane";
import { SearchBox } from "@/components/search-box";
import { SubPage } from "@/components/sub-page";
import { useTheme } from "@/components/theme-provider";
import { useConsoleLook } from "@/features/docker/components/console-look";
import { useSessionFullscreen } from "@/features/remote-desktop/use-session-fullscreen";
import { useIsMobile } from "@/hooks/use-mobile";
import { copyToClipboard } from "@/lib/clipboard";
import type { Recording } from "@/types/session-recording/api";
import { AccessList } from "../AccessList";
import { clock, typeName } from "../format";
import { getRecording, verifyRecording } from "../recordings-api";
import { useRecordingActions } from "../use-recording-actions";
import { PlayerControls } from "./PlayerControls";
import { usePlayback } from "./use-playback";
import { useRecordingSearch } from "./use-recording-search";

const JUMP_MS = 5000;

/** Plays one recording of any type. */
export function RecordingPlayer({
  id,
  known,
  startAt,
  onBack,
}: {
  id: number;
  /** The recording, when the list already has it. */
  known?: Recording;
  /** In seconds. */
  startAt: number;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { mode } = useTheme();
  const [recording, setRecording] = useState<Recording | null>(known ?? null);
  const [missing, setMissing] = useState(false);
  const [hold, setHold] = useState(known?.hold ?? false);
  const [showAccess, setShowAccess] = useState(false);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [room, setRoom] = useState<HTMLElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const { fullscreen, toggle: toggleFullscreen } =
    useSessionFullscreen(rootRef);
  const actions = useRecordingActions();
  const look = useConsoleLook(null, mode);

  useEffect(() => {
    if (known) return;
    let active = true;
    getRecording(id)
      .then((found) => {
        if (!active) return;
        setRecording(found);
        setHold(found.hold);
      })
      .catch(() => active && setMissing(true));
    return () => {
      active = false;
    };
  }, [id, known]);

  const { player, state, problem } = usePlayback(
    recording,
    room,
    look,
    startAt,
  );
  const found = useRecordingSearch(id, query);

  // The recording keeps its own size and is scaled to the room there is.
  useEffect(() => {
    const parent = room?.parentElement;
    const stage = player?.terminal ?? player?.desktop;
    if (!parent || !stage) return;
    const fit = () =>
      stage.fit(parent.clientWidth, parent.clientHeight, fullscreen);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [room, player, fullscreen]);

  const isTerminal = recording?.format === "asciicast";
  const isText = recording?.format === "text";
  const playback = player?.playback;

  const goToMatch = async (direction: 1 | -1) => {
    if (!playback || found.matches.length === 0) return;
    const now = state.position / 1000;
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

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (!playback || event.ctrlKey || event.metaKey || event.altKey) return;
    if (target.closest("input, [role=menu], [role=listbox]")) return;
    const onSlider = !!target.closest("[role=slider]");
    if (event.key === " " && (onSlider || !target.closest("button"))) {
      playback.toggle();
    } else if (event.key === "ArrowLeft") {
      void playback.seek(state.position - JUMP_MS);
    } else if (event.key === "ArrowRight") {
      void playback.seek(state.position + JUMP_MS);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  const copy = async () => {
    if (await copyToClipboard(player?.terminal?.copyText() ?? "")) {
      toast.success(t("player.copied"));
    }
  };

  const verify = async () => {
    try {
      const status = await verifyRecording(id);
      const text = t(`verify.${status}`);
      if (status === "ok") toast.success(text);
      else if (status === "unknown") toast.info(text);
      else toast.error(text);
    } catch {
      toast.error(t("list.actionFailed"));
    }
  };

  if (missing || (!recording && problem)) {
    return (
      <SubPage onBack={onBack} title={t("list.title")}>
        <EmptyState icon={DeviceCameraVideoIcon} title={t("player.missing")} />
      </SubPage>
    );
  }

  const more: RowAction[] = recording
    ? [
        {
          id: "link",
          label: t("player.copyLink"),
          onSelect: () => void actions.copyLink(id),
        },
        ...(isText
          ? []
          : [
              {
                id: "link-at",
                label: t("player.copyLinkAt", { time: clock(state.position) }),
                onSelect: () =>
                  void actions.copyLink(id, state.position / 1000),
              },
            ]),
        ...(isTerminal && isMobile
          ? [
              {
                id: "copy",
                label: t("player.copy"),
                onSelect: () => void copy(),
              },
            ]
          : []),
        {
          id: "verify",
          label: t("player.verify"),
          separator: true,
          onSelect: () => void verify(),
        },
        ...(actions.mayAudit
          ? [
              {
                id: "access",
                label: t("player.access"),
                onSelect: () => setShowAccess(true),
              },
              {
                id: "hold",
                label: t(hold ? "list.holdOff" : "list.holdOn"),
                onSelect: () =>
                  void actions
                    .setHold(recording, !hold)
                    .then((ok) => ok && setHold(!hold)),
              },
            ]
          : []),
        ...(actions.mayDelete
          ? [
              {
                id: "delete",
                label: t("list.delete"),
                danger: true,
                separator: true,
                onSelect: () =>
                  void actions
                    .remove([recording])
                    .then((gone) => gone.length > 0 && onBack()),
              },
            ]
          : []),
      ]
    : [];

  const facts = recording
    ? [
        recording.username,
        formatDateTime(recording.startedAt, { month: "short" }),
        typeName(recording.protocol, t),
      ].filter(Boolean)
    : [];

  const searchParts = isTerminal && (
    <span className="flex min-w-0 items-center gap-1">
      <SearchBox
        value={query}
        onChange={(value) => {
          setQuery(value);
          if (!value) player?.terminal?.highlight("");
        }}
        placeholder={t("player.search")}
        onEnter={() => void goToMatch(1)}
        autoFocus={isMobile}
      />
      {query.trim() && (
        <span
          role="status"
          className="shrink-0 whitespace-nowrap text-small tabular-nums text-fg-dim"
        >
          {found.searching
            ? ""
            : found.failed
              ? t("player.searchFailed")
              : found.more
                ? t("player.foundMore", { count: found.matches.length })
                : t("player.found", { count: found.matches.length })}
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

  return (
    <SubPage
      onBack={onBack}
      title={recording?.target ?? t("list.noHost")}
      status={isMobile ? undefined : facts.join(" | ")}
      scroll={false}
      actions={
        recording && (
          <>
            {recording.cutShort && (
              <Badge variant="warn" title={t(`cut.${recording.cutShort}`)}>
                {t("player.cutShort")}
              </Badge>
            )}
            {hold && !isMobile && <Badge>{t("list.onHold")}</Badge>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                {isMobile ? (
                  <IconButton label={t("export.title")}>
                    <DownloadIcon />
                  </IconButton>
                ) : (
                  <Button>
                    <DownloadIcon />
                    {t("export.title")}
                  </Button>
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {actions.exportActions([recording]).map((action) => (
                  <DropdownMenuItem
                    key={action.id}
                    onSelect={() => action.onSelect()}
                  >
                    {action.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <RowMenuButton actions={more} />
          </>
        )
      }
    >
      <Pane
        ref={rootRef}
        className="flex flex-1 flex-col"
        onKeyDownCapture={onKeyDown}
      >
        <div
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-clip"
          style={
            recording?.format === "guacamole"
              ? undefined
              : { background: look.colors.background }
          }
          data-slot="recording-screen"
          data-check-bg="skip"
          data-seeking={state.seeking || undefined}
        >
          <div
            ref={setRoom}
            dir="ltr"
            className={problem ? "hidden" : undefined}
          />
          {!player && !problem && (
            <div className="absolute inset-0 flex">
              <LoadingState />
            </div>
          )}
          {problem && (
            <Pane className="absolute inset-0 flex">
              <EmptyState
                icon={DeviceCameraVideoIcon}
                title={t(
                  problem === "unsupported"
                    ? "player.unsupported"
                    : "player.failed",
                )}
              />
            </Pane>
          )}
        </div>
        {!isText && !problem && (
          <PlayerControls
            player={player}
            state={state}
            matches={found.matches.map(({ at }) => at)}
            fullscreen={fullscreen}
            onFullscreen={toggleFullscreen}
            search={isMobile ? undefined : searchParts}
          >
            {isTerminal && isMobile && (
              <IconButton
                label={t("player.search")}
                aria-pressed={searchOpen}
                onClick={() => setSearchOpen(!searchOpen)}
              >
                <SearchIcon />
              </IconButton>
            )}
            {isTerminal && !isMobile && (
              <IconButton label={t("player.copy")} onClick={() => void copy()}>
                <CopyIcon />
              </IconButton>
            )}
          </PlayerControls>
        )}
        {isMobile && searchOpen && isTerminal && (
          <div className="flex shrink-0 px-3 pb-2">{searchParts}</div>
        )}
      </Pane>
      {showAccess && (
        <AccessList id={id} onClose={() => setShowAccess(false)} />
      )}
    </SubPage>
  );
}
