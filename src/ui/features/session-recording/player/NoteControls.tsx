import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { NoteIcon, PlusIcon } from "@/components/icons";
import { TimeMarks } from "@/components/time-marks";
import { useIsMobile } from "@/hooks/use-mobile";
import { clock } from "../format";
import type { RecordingNotesState } from "./use-recording-notes";

/** Add note, and the button that shows the list. */
export function NoteButtons({
  notes,
  listOpen,
  ready,
}: {
  notes: RecordingNotesState;
  listOpen: boolean;
  /** The player can be asked for the time. */
  ready: boolean;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const toggle = () => notes.setShown(!listOpen);
  if (isMobile) {
    return (
      <>
        <IconButton label={t("note.add")} disabled={!ready} onClick={notes.add}>
          <PlusIcon />
        </IconButton>
        <IconButton
          label={t("note.title")}
          aria-pressed={listOpen}
          onClick={toggle}
        >
          <NoteIcon />
        </IconButton>
      </>
    );
  }
  return (
    <>
      <Button
        variant="ghost"
        disabled={!ready}
        aria-keyshortcuts="N"
        title="N"
        onClick={notes.add}
      >
        <PlusIcon />
        {t("note.add")}
      </Button>
      <Button variant="ghost" aria-pressed={listOpen} onClick={toggle}>
        <NoteIcon />
        {t("note.title")}
        {notes.notes.length > 0 && (
          <span className="tabular-nums text-fg-dim">{notes.notes.length}</span>
        )}
      </Button>
    </>
  );
}

/** Where the notes are, over the seek bar. */
export function NoteMarks({
  notes,
  duration,
}: {
  notes: RecordingNotesState;
  duration: number;
}) {
  const { t } = useTranslation();
  if (!duration || notes.notes.length === 0) return null;
  const all = notes.notes;
  return (
    <TimeMarks
      places={all.map(({ at }) => Math.min(1, at / duration))}
      label={(group) => {
        const first = all[group[0]];
        const time = clock(first.at);
        return group.length > 1
          ? t("note.marks", { count: group.length, time })
          : t("note.mark", { time, text: first.text });
      }}
      onSelect={(group) => {
        // Again on the same mark goes on to the next note under it.
        const last = group.findIndex((i) => all[i].id === notes.selected);
        notes.jump(all[group[(last + 1) % group.length]]);
      }}
    />
  );
}
