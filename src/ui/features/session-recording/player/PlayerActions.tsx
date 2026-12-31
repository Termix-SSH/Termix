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
import { DownloadIcon } from "@/components/icons";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { useIsMobile } from "@/hooks/use-mobile";
import type { Recording } from "@/types/session-recording/api";
import { clock } from "../format";
import { verifyRecording } from "../recordings-api";
import type { useRecordingActions } from "../use-recording-actions";

/** The buttons at the top of the player: export and everything else. */
export function PlayerActions({
  recording,
  actions,
  hold,
  onHoldChange,
  position,
  onCopyScreen,
  onShowAccess,
  onDeleted,
}: {
  recording: Recording;
  actions: ReturnType<typeof useRecordingActions>;
  hold: boolean;
  onHoldChange: (hold: boolean) => void;
  /** Milliseconds. */
  position: number;
  onCopyScreen: () => void;
  onShowAccess: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { id } = recording;
  const isTerminal = recording.format === "asciicast";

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

  const auditActions: RowAction[] = [
    { id: "access", label: t("player.access"), onSelect: onShowAccess },
    {
      id: "hold",
      label: t(hold ? "list.holdOff" : "list.holdOn"),
      onSelect: () =>
        void actions
          .setHold(recording, !hold)
          .then((ok) => ok && onHoldChange(!hold)),
    },
  ];
  const deleteActions: RowAction[] = [
    {
      id: "delete",
      label: t("list.delete"),
      danger: true,
      separator: true,
      onSelect: () =>
        void actions
          .remove([recording])
          .then((gone) => gone.length > 0 && onDeleted()),
    },
  ];
  const more: RowAction[] = [
    {
      id: "link",
      label: t("player.copyLink"),
      onSelect: () => void actions.copyLink(id),
    },
    ...(recording.format === "text"
      ? []
      : [
          {
            id: "link-at",
            label: t("player.copyLinkAt", { time: clock(position) }),
            onSelect: () => void actions.copyLink(id, position / 1000),
          },
        ]),
    ...(isTerminal && isMobile
      ? [{ id: "copy", label: t("player.copy"), onSelect: onCopyScreen }]
      : []),
    {
      id: "verify",
      label: t("player.verify"),
      separator: true,
      onSelect: () => void verify(),
    },
    ...(actions.mayAudit ? auditActions : []),
    ...(actions.mayDelete ? deleteActions : []),
  ];

  return (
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
  );
}
