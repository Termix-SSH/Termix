import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-hooks";
import type { RecordingNote } from "@/types/session-recording/api";
import { addNote, changeNote, deleteNote, listNotes } from "../recordings-api";
import type { OpenPlayer } from "./use-playback";

/** A note being written: a new one has no id yet. */
export interface NoteDraft {
  id?: number;
  /** Milliseconds since the start. */
  at: number;
  text: string;
}

/** A jump lands this close to its note. */
const SAME_PLACE_MS = 50;

/** The note before or after this place. Around at the ends. */
function neighbor(
  notes: RecordingNote[],
  position: number,
  current: number | null,
  direction: 1 | -1,
): RecordingNote | undefined {
  // Several notes can sit on one time, so go by the one jumped to last.
  const index = notes.findIndex(
    (note) =>
      note.id === current && Math.abs(note.at - position) <= SAME_PLACE_MS,
  );
  if (index >= 0) {
    return notes[(index + direction + notes.length) % notes.length];
  }
  return direction > 0
    ? (notes.find((note) => note.at > position + SAME_PLACE_MS) ?? notes[0])
    : ([...notes]
        .reverse()
        .find((note) => note.at < position - SAME_PLACE_MS) ?? notes.at(-1));
}

/** The notes of a recording and what can be done with them in the player. */
export function useRecordingNotes(
  recordingId: number,
  enabled: boolean,
  player: OpenPlayer | null,
  startFocus: () => void,
) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [notes, setNotes] = useState<RecordingNote[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">(
    "loading",
  );
  /** Null until the person opens or closes the list. */
  const [shown, setShown] = useState<boolean | null>(null);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setNotes(await listNotes(recordingId));
      setStatus("ready");
    } catch {
      setStatus("failed");
    }
  }, [recordingId]);

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  const jump = (note: RecordingNote) => {
    setSelected(note.id);
    player?.playback.pause();
    void player?.playback.seek(note.at);
  };

  const write = (next: NoteDraft) => {
    player?.playback.pause();
    setShown(true);
    setDraft(next);
  };

  const close = () => {
    setDraft(null);
    startFocus();
  };

  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } catch {
      toast.error(t("list.actionFailed"));
      return false;
    }
    await load();
    return true;
  };

  return {
    enabled,
    notes,
    status,
    shown,
    draft,
    selected,
    load,
    jump,
    close,
    setShown,
    add() {
      if (!enabled || !player) return;
      const at = Math.round(player.playback.getState().position);
      write({ at, text: "" });
    },
    edit: ({ id, at, text }: RecordingNote) => write({ id, at, text }),
    step(direction: 1 | -1) {
      if (!player) return;
      const { position } = player.playback.getState();
      const note = neighbor(notes, position, selected, direction);
      if (note) jump(note);
    },
    async save(text: string) {
      if (!draft) return;
      const { id, at } = draft;
      const saved = await attempt(() =>
        id ? changeNote(recordingId, id, text) : addNote(recordingId, at, text),
      );
      if (saved) close();
    },
    async remove(note: RecordingNote) {
      // The question is drawn outside the full screen player.
      if (document.fullscreenElement) await document.exitFullscreen();
      const sure = await confirm({
        title: t("note.ask"),
        description: note.text,
        confirmLabel: t("common.delete"),
        destructive: true,
      });
      if (!sure) return;
      if (draft?.id === note.id) setDraft(null);
      await attempt(() => deleteNote(recordingId, note.id));
    },
  };
}

export type RecordingNotesState = ReturnType<typeof useRecordingNotes>;
