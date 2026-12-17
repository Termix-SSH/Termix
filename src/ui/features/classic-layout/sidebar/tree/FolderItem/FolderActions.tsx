import { type HostFolder } from "@/types/ui-types";
import { useTranslation } from "@/app-api";
import {
  FileDirectoryOpenFillIcon,
  KeyIcon,
  PencilIcon,
  ShareAndroidIcon,
  SlidersIcon,
  TrashIcon,
} from "@/components/icons";

import { kit } from "@/components/kit-looks";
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
  const actionButtonClass = `flex items-center justify-center size-6 text-fg-dim hover:text-fg ${kit.hover}`;
  return (
    <span className="hidden items-center gap-1 ml-0 group-hover/folder:flex group-focus-within/folder:flex [@media(hover:none)]:flex">
      <button
        type="button"
        title={t("hosts.openAllSessions")}
        className={actionButtonClass}
        onClick={(e) => {
          e.stopPropagation();
          onOpenAllSessions(folder);
        }}
      >
        <FileDirectoryOpenFillIcon className="size-3" />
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
          <ShareAndroidIcon className="size-3" />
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
          <KeyIcon className="size-3" />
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
        <SlidersIcon className="size-3" />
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
          <PencilIcon className="size-3" />
        </button>
      )}
      {!managed && (
        <button
          type="button"
          title={t("hosts.deleteFolder")}
          className={`${actionButtonClass} hover:text-error`}
          onClick={(e) => {
            e.stopPropagation();
            onDeleteFolder(folder);
          }}
        >
          <TrashIcon className="size-3" />
        </button>
      )}
    </span>
  );
}
