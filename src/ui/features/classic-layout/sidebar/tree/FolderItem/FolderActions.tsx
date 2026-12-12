import type { HostFolder } from "@/plugin-host/sdk-ui";
import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import {
  FolderOpen,
  KeyRound,
  Pencil,
  Settings2,
  Share2,
  Trash2,
} from "lucide-react";

export function FolderActions({
  folder,
  managed,
  onOpenAllSessions,
  onShareFolder,
  onPersonalLogin,
  onManageFolder,
  onDeleteFolder,
}: {
  folder: HostFolder;
  managed?: boolean;
  onOpenAllSessions: (folder: HostFolder) => void;
  onShareFolder?: (folder: HostFolder) => void;
  /** Set when the folder holds hosts shared with this user. */
  onPersonalLogin?: () => void;
  onManageFolder: (folder: HostFolder) => void;
  onDeleteFolder: (folder: HostFolder) => void;
}) {
  const { t } = useTranslation();
  const actionButtonClass =
    "flex items-center justify-center size-6 text-muted-foreground/60 hover:text-foreground hover:bg-background/80 transition-colors";
  return (
    <span className="hidden items-center gap-0.5 ml-0.5 group-hover/folder:flex group-focus-within/folder:flex [@media(hover:none)]:flex">
      <button
        type="button"
        title={t("hosts.openAllSessions")}
        className={actionButtonClass}
        onClick={(e) => {
          e.stopPropagation();
          onOpenAllSessions(folder);
        }}
      >
        <FolderOpen className="size-3" />
      </button>
      {onShareFolder && (
        <button
          type="button"
          title={t("hosts.shareFolder")}
          className={actionButtonClass}
          onClick={(e) => {
            e.stopPropagation();
            onShareFolder(folder);
          }}
        >
          <Share2 className="size-3" />
        </button>
      )}
      {onPersonalLogin && (
        <button
          type="button"
          title={t("sharing.folderLogin.action")}
          aria-label={t("sharing.folderLogin.action")}
          className={actionButtonClass}
          onClick={(e) => {
            e.stopPropagation();
            onPersonalLogin();
          }}
        >
          <KeyRound className="size-3" />
        </button>
      )}
      <button
        type="button"
        title={t("hostDefaults.folderDefaultsAction")}
        className={actionButtonClass}
        onClick={(e) => {
          e.stopPropagation();
          window.dispatchEvent(
            new CustomEvent("host-manager:edit-defaults", {
              detail: {
                level: "folder",
                folderName: folder.path ?? folder.name,
              },
            }),
          );
        }}
      >
        <Settings2 className="size-3" />
      </button>
      {!managed && (
        <button
          type="button"
          title={t("hosts.editFolder")}
          className={actionButtonClass}
          onClick={(e) => {
            e.stopPropagation();
            onManageFolder(folder);
          }}
        >
          <Pencil className="size-3" />
        </button>
      )}
      {!managed && (
        <button
          type="button"
          title={t("hosts.deleteFolder")}
          className={`${actionButtonClass} hover:text-destructive`}
          onClick={(e) => {
            e.stopPropagation();
            onDeleteFolder(folder);
          }}
        >
          <Trash2 className="size-3" />
        </button>
      )}
    </span>
  );
}
