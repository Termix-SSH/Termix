import type { RowAction } from "@/components/row-actions";
import type { Recording } from "@/types/session-recording/api";
import type { useRecordingActions } from "./use-recording-actions";

/** What can be done with one row of the list. */
export function recordingRowActions(
  recording: Recording,
  {
    t,
    actions,
    onOpen,
    onHeld,
    onRemove,
  }: {
    t: (key: string, options?: Record<string, unknown>) => string;
    actions: ReturnType<typeof useRecordingActions>;
    onOpen: (recording: Recording) => void;
    onHeld: () => void;
    onRemove: (list: Recording[]) => void;
  },
): RowAction[] {
  const rows: RowAction[] = [
    { id: "play", label: t("list.play"), onSelect: () => onOpen(recording) },
    {
      id: "link",
      label: t("player.copyLink"),
      onSelect: () => void actions.copyLink(recording.id),
    },
    ...actions.exportActions([recording]).map((action, index) => ({
      ...action,
      label: t("export.as", { format: action.label }),
      separator: index === 0,
    })),
  ];
  if (actions.mayAudit) {
    rows.push({
      id: "hold",
      label: t(recording.hold ? "list.holdOff" : "list.holdOn"),
      separator: true,
      onSelect: () =>
        void actions.setHold(recording, !recording.hold).then((ok) => {
          if (ok) onHeld();
        }),
    });
  }
  if (actions.mayDelete) {
    rows.push({
      id: "delete",
      label: t("list.delete"),
      danger: true,
      separator: true,
      onSelect: () => onRemove([recording]),
    });
  }
  return rows;
}
