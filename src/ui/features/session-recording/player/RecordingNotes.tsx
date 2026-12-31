import { useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { PencilIcon, TrashIcon } from "@/components/icons";
import { SideList } from "@/components/layouts/layouts";
import { List, ListCard, ListRow } from "@/components/list";
import { LoadingState } from "@/components/loading-state";
import type { RowAction } from "@/components/row-actions";
import { Textarea } from "@/components/textarea";
import {
  MAX_NOTE_LENGTH,
  type RecordingNote,
} from "@/types/session-recording/api";
import { clock } from "../format";
import type { NoteDraft, RecordingNotesState } from "./use-recording-notes";

function NoteForm({
  draft,
  onSave,
  onCancel,
}: {
  draft: NoteDraft;
  onSave: (text: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(draft.text);
  const [busy, setBusy] = useState(false);
  const label = t("note.at", { time: clock(draft.at) });
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    await onSave(text);
    setBusy(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") onCancel();
    else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      void save();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="flex flex-col gap-2 p-2" onKeyDown={onKeyDown}>
      <span className="text-small text-fg-dim">{label}</span>
      <Textarea
        aria-label={label}
        autoFocus
        rows={3}
        maxLength={MAX_NOTE_LENGTH}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex items-center justify-end gap-2">
        <span className="flex-1 text-small tabular-nums text-fg-dim">
          {text.length} / {MAX_NOTE_LENGTH}
        </span>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="default"
          disabled={!text.trim() || busy}
          onClick={() => void save()}
        >
          {t("note.save")}
        </Button>
      </div>
    </div>
  );
}

/** Arrows, Home and End move between the rows, which are one Tab stop. */
function moveRow(event: KeyboardEvent<HTMLElement>) {
  const rows = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      "[data-slot=list-row]",
    ),
  ];
  const index = rows.indexOf(event.target as HTMLElement);
  const next = {
    ArrowUp: index - 1,
    ArrowDown: index + 1,
    Home: 0,
    End: rows.length - 1,
  }[event.key];
  if (index < 0 || next === undefined) return;
  event.preventDefault();
  rows[next]?.focus();
}

/** The notes of a recording, beside the player. */
export function RecordingNotes({
  notes,
  hold,
  mayDelete,
}: {
  notes: RecordingNotesState;
  hold: boolean;
  /** May delete the recording, so also other people's notes. */
  mayDelete: boolean;
}) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const tabStop =
    notes.notes.find(({ id }) => id === (focused ?? notes.selected))?.id ??
    notes.notes[0]?.id;

  const menu = (note: RecordingNote): RowAction[] => [
    ...(!hold && note.mine
      ? [
          {
            id: "edit",
            label: t("common.edit"),
            icon: <PencilIcon />,
            onSelect: () => notes.edit(note),
          },
        ]
      : []),
    ...(!hold && (note.mine || mayDelete)
      ? [
          {
            id: "delete",
            label: t("common.delete"),
            icon: <TrashIcon />,
            danger: true,
            onSelect: () => void notes.remove(note),
          },
        ]
      : []),
  ];

  const empty = () => {
    if (notes.status === "loading") return <LoadingState />;
    if (notes.status === "failed") {
      return (
        <EmptyState
          title={t("note.loadFailed")}
          action={
            <Button onClick={() => void notes.load()}>{t("list.retry")}</Button>
          }
        />
      );
    }
    return <EmptyState title={t("note.empty")} hint={t("note.emptyHint")} />;
  };

  return (
    <SideList
      title={t("note.title")}
      open
      onClose={() => notes.setShown(false)}
    >
      {notes.draft && (
        <NoteForm
          key={notes.draft.id ?? `new-${notes.draft.at}`}
          draft={notes.draft}
          onSave={notes.save}
          onCancel={notes.close}
        />
      )}
      {hold && notes.notes.length > 0 && (
        <p className="p-2 text-small text-fg-dim">{t("note.hold")}</p>
      )}
      {notes.notes.length === 0 ? (
        !notes.draft && empty()
      ) : (
        <div ref={listRef} className="p-2" onKeyDown={moveRow}>
          <List label={t("note.title")} separated>
            {notes.notes.map((note) => (
              <ListCard key={note.id}>
                <ListRow
                  title={clock(note.at)}
                  detail={note.username ?? ""}
                  aria-label={t("note.mark", {
                    time: clock(note.at),
                    text: note.text,
                  })}
                  menu={menu(note)}
                  selected={notes.selected === note.id}
                  tabIndex={note.id === tabStop ? 0 : -1}
                  onFocus={() => setFocused(note.id)}
                  onSelect={() => notes.jump(note)}
                />
                <p
                  className="cursor-pointer whitespace-pre-wrap wrap-anywhere px-2 py-1 text-normal"
                  onClick={() => notes.jump(note)}
                >
                  {note.text}
                </p>
              </ListCard>
            ))}
          </List>
        </div>
      )}
    </SideList>
  );
}
