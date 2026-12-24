import { useTranslation } from "@/app-api";
import { Button, IconButton } from "@/components/button";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  CopyIcon,
  HistoryIcon,
  NoteIcon,
  PencilIcon,
  PlayIcon,
  ServerIcon,
  ShareAndroidIcon,
  TrashIcon,
} from "@/components/icons";
import { ListBadge } from "@/components/list";
import { ActionRow, Pane } from "@/components/pane";
import { RowMenuButton, type RowAction } from "@/components/row-actions";
import { SectionHeading } from "@/components/form-row";
import { TargetTerminals, type OpenTerminal } from "./TargetTerminals";
import type { Snippet } from "./types";

/** One snippet on the page: what it runs, where, and what can be done. */
export function SnippetDetail({
  snippet,
  targetHostNames,
  terminals,
  selectedTerminals,
  onSelectedTerminalsChange,
  folderNames,
  can,
  onRun,
  onRunOnHosts,
  onCopy,
  onEdit,
  onShare,
  onHistory,
  schedules,
  onMove,
  onShift,
  onDelete,
}: {
  snippet: Snippet;
  targetHostNames: string[];
  terminals: OpenTerminal[];
  selectedTerminals: Set<string>;
  onSelectedTerminalsChange: (next: Set<string>) => void;
  folderNames: string[];
  can: { edit: boolean; delete: boolean; share: boolean };
  onRun: () => void;
  onRunOnHosts: () => void;
  onCopy: () => void;
  onEdit: () => void;
  onShare: () => void;
  onHistory: () => void;
  /** The schedule section, for snippets that run. */
  schedules?: React.ReactNode;
  onMove: (folder: string | null) => void;
  onShift: (step: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const narrow = useIsMobile();
  const owned = !snippet.isShared;

  const menu: RowAction[] = [
    {
      id: "copy",
      label: t("copyToClipboard"),
      icon: <CopyIcon />,
      onSelect: onCopy,
    },
  ];
  if (can.edit && owned) {
    menu.push(
      {
        id: "up",
        label: t("moveUp"),
        separator: true,
        onSelect: () => onShift(-1),
      },
      { id: "down", label: t("moveDown"), onSelect: () => onShift(1) },
    );
    if (snippet.folder) {
      menu.push({
        id: "folder:none",
        label: t("moveOutOfFolder"),
        onSelect: () => onMove(null),
      });
    }
    for (const name of folderNames) {
      if (name === snippet.folder) continue;
      menu.push({
        id: `folder:${name}`,
        label: t("moveToNamedFolder", { name }),
        onSelect: () => onMove(name),
      });
    }
  }
  if (can.delete && owned) {
    menu.push({
      id: "delete",
      label: t("deleteSnippet"),
      icon: <TrashIcon />,
      danger: true,
      separator: true,
      onSelect: onDelete,
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ActionRow
        end={
          <>
            {can.edit &&
              owned &&
              (narrow ? (
                <IconButton label={t("editSnippetTitle")} onClick={onEdit}>
                  <PencilIcon />
                </IconButton>
              ) : (
                <Button variant="ghost" onClick={onEdit}>
                  <PencilIcon />
                  {t("editSnippetTitle")}
                </Button>
              ))}
            {can.share &&
              owned &&
              (narrow ? (
                <IconButton label={t("shareSnippet")} onClick={onShare}>
                  <ShareAndroidIcon />
                </IconButton>
              ) : (
                <Button variant="ghost" onClick={onShare}>
                  <ShareAndroidIcon />
                  {t("shareSnippet")}
                </Button>
              ))}
            {narrow ? (
              <IconButton label={t("historyTitle")} onClick={onHistory}>
                <HistoryIcon />
              </IconButton>
            ) : (
              <Button variant="ghost" onClick={onHistory}>
                <HistoryIcon />
                {t("historyTitle")}
              </Button>
            )}
            <RowMenuButton actions={menu} />
          </>
        }
      >
        <Button variant="primary" onClick={onRun}>
          {snippet.isNote ? <NoteIcon /> : <PlayIcon />}
          {t(snippet.isNote ? "pasteToTerminal" : "run")}
        </Button>
        {!snippet.isNote && (
          <Button onClick={onRunOnHosts}>
            <ServerIcon />
            {t("runOnHosts")}
          </Button>
        )}
      </ActionRow>
      <Pane
        edge="top"
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 truncate text-medium font-strong text-fg">
            {snippet.name}
          </h2>
          {snippet.isNote && <ListBadge>{t("typeNote")}</ListBadge>}
          {snippet.isShared && <ListBadge>{t("sharedBadge")}</ListBadge>}
        </div>
        {snippet.description && (
          <p className="text-normal text-fg-dim">{snippet.description}</p>
        )}
        <pre
          tabIndex={0}
          translate="no"
          className="min-w-0 overflow-x-auto whitespace-pre-wrap break-all font-mono text-normal text-fg"
        >
          {snippet.content}
        </pre>
        {terminals.length > 0 && (
          <>
            <SectionHeading title={t("targetTerminals")} />
            <TargetTerminals
              terminals={terminals}
              selected={selectedTerminals}
              onChange={onSelectedTerminalsChange}
            />
          </>
        )}
        {!snippet.isNote && targetHostNames.length > 0 && (
          <>
            <SectionHeading title={t("targetHostsLabel")} />
            <p className="text-normal text-fg-dim">
              {targetHostNames.join(" | ")}
            </p>
          </>
        )}
        {schedules}
      </Pane>
    </div>
  );
}
