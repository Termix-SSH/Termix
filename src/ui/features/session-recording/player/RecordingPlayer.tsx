import { formatDateTime } from "@/lib/format";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { EmptyState } from "@/components/empty-state";
import { DeviceCameraVideoIcon } from "@/components/icons";
import { Pane } from "@/components/pane";
import { SubPage } from "@/components/sub-page";
import { useTheme } from "@/look/use-theme";
import { useConsoleLook } from "@/features/docker/components/console-look";
import { useSessionFullscreen } from "@/features/remote-desktop/use-session-fullscreen";
import { useIsMobile } from "@/hooks/use-mobile";
import { copyToClipboard } from "@/lib/clipboard";
import type { Recording } from "@/types/session-recording/api";
import { AccessList } from "../AccessList";
import { typeName } from "../format";
import { useRecordingActions } from "../use-recording-actions";
import { PlayerActions } from "./PlayerActions";
import { PlayerBar } from "./PlayerBar";
import { playerKeyDown } from "./player-keys";
import { RecordingNotes } from "./RecordingNotes";
import { RecordingScreen } from "./RecordingScreen";
import { usePlayback } from "./use-playback";
import { useRecording } from "./use-recording";
import { useRecordingNotes } from "./use-recording-notes";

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
  const { recording, missing, hold, setHold } = useRecording(id, known);
  const [showAccess, setShowAccess] = useState(false);
  const [room, setRoom] = useState<HTMLElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const { fullscreen, toggle: toggleFullscreen } =
    useSessionFullscreen(rootRef);
  const actions = useRecordingActions();
  const look = useConsoleLook(null, mode);

  const { player, state, problem } = usePlayback(
    recording,
    room,
    look,
    startAt,
  );
  // Old text logs have no times, and a running session is not finished.
  const takesNotes =
    !!recording?.endedAt && recording.format !== "text" && !problem;
  const focusPlayer = () => rootRef.current?.focus({ preventScroll: true });
  const notes = useRecordingNotes(id, takesNotes, player, focusPlayer);
  // Beside the player it opens by itself; on a phone it would cover it.
  const notesOpen =
    takesNotes && (notes.shown ?? (!isMobile && notes.notes.length > 0));

  // So the keys work before anything is clicked.
  useEffect(focusPlayer, []);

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
  const onKeyDown = (event: KeyboardEvent) => {
    const playback = player?.playback;
    if (!playback) return;
    playerKeyDown(event, {
      toggle: () => playback.toggle(),
      seekBy: (ms) => void playback.seek(state.position + ms),
      notes: takesNotes ? notes : undefined,
    });
  };

  const copy = async () => {
    if (await copyToClipboard(player?.terminal?.copyText() ?? "")) {
      toast.success(t("player.copied"));
    }
  };

  if (missing || (!recording && problem)) {
    return (
      <SubPage onBack={onBack} title={t("list.title")}>
        <EmptyState icon={DeviceCameraVideoIcon} title={t("player.missing")} />
      </SubPage>
    );
  }

  const facts = recording
    ? [
        recording.username,
        formatDateTime(recording.startedAt, { month: "short" }),
        typeName(recording.protocol, t),
      ].filter(Boolean)
    : [];

  return (
    <SubPage
      onBack={onBack}
      title={recording?.target ?? t("list.noHost")}
      status={isMobile ? undefined : facts.join(" | ")}
      scroll={false}
      actions={
        recording && (
          <PlayerActions
            recording={recording}
            actions={actions}
            hold={hold}
            onHoldChange={setHold}
            position={state.position}
            onCopyScreen={() => void copy()}
            onShowAccess={() => setShowAccess(true)}
            onDeleted={onBack}
          />
        )
      }
    >
      <Pane
        ref={rootRef}
        tabIndex={-1}
        className="flex flex-1 outline-none"
        onKeyDownCapture={onKeyDown}
      >
        <Pane className="flex flex-1 flex-col">
          <RecordingScreen
            roomRef={setRoom}
            background={
              recording?.format === "guacamole"
                ? undefined
                : look.colors.background
            }
            loading={!player}
            seeking={state.seeking}
            problem={problem}
          />
          {!isText && !problem && (
            <PlayerBar
              id={id}
              isTerminal={isTerminal}
              player={player}
              state={state}
              notes={takesNotes ? notes : undefined}
              notesOpen={notesOpen}
              fullscreen={fullscreen}
              onFullscreen={toggleFullscreen}
              onCopyScreen={() => void copy()}
            />
          )}
        </Pane>
        {notesOpen && (
          <RecordingNotes
            notes={notes}
            hold={hold}
            mayDelete={actions.mayDelete}
          />
        )}
      </Pane>
      {showAccess && (
        <AccessList id={id} onClose={() => setShowAccess(false)} />
      )}
    </SubPage>
  );
}
