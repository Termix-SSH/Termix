import { type Host, type HostFolder } from "@/types/ui-types";
import { useFolderMenuItems } from "@/sidebar/host-contributions";
import { useTranslation } from "@/app-api";
import {
  FileDirectoryOpenFillIcon,
  KeyIcon,
  PencilIcon,
  ShareAndroidIcon,
  SlidersIcon,
  TrashIcon,
} from "@/components/icons";
import { RowMenuButton, type RowAction } from "@/components/row-actions";

import { kit } from "@/components/kit-looks";

/** What a folder's buttons and its right click menu offer. */
export function useFolderActions({
  folder,
  smart,
  managed,
  onOpenAllSessions,
  onShareFolder,
  onPersonalLogin,
  onManageFolder,
  onDeleteFolder,
  hosts,
}: {
  folder: HostFolder;
  /** Every host in it, for what features add to the menu. */
  hosts?: Host[];
  /** A saved filter: only opening, editing and deleting apply. */
  smart?: boolean;
  managed?: boolean;
  onOpenAllSessions: (folder: HostFolder) => void;
  onShareFolder?: (folder: HostFolder) => void;
  /** Set when the folder holds hosts shared with this user. */
  onPersonalLogin?: () => void;
  onManageFolder: (folder: HostFolder) => void;
  onDeleteFolder: (folder: HostFolder) => void;
}): RowAction[] {
  const { t } = useTranslation();
  const extra = useFolderMenuItems();
  const actions: RowAction[] = [
    {
      id: "open-all",
      label: t("hosts.openAllSessions"),
      icon: <FileDirectoryOpenFillIcon />,
      onSelect: () => onOpenAllSessions(folder),
    },
  ];
  if (onShareFolder && !smart)
    actions.push({
      id: "share",
      label: t("hosts.shareFolder"),
      icon: <ShareAndroidIcon />,
      onSelect: () => onShareFolder(folder),
    });
  if (onPersonalLogin)
    actions.push({
      id: "login",
      label: t("sharing.folderLogin.action"),
      icon: <KeyIcon />,
      onSelect: onPersonalLogin,
    });
  if (!smart)
    actions.push({
      id: "defaults",
      label: t("hostDefaults.folderDefaultsAction"),
      icon: <SlidersIcon />,
      onSelect: () =>
        window.dispatchEvent(
          new CustomEvent("host-manager:edit-defaults", {
            detail: { level: "folder", folderName: folder.path ?? folder.name },
          }),
        ),
    });
  if (!smart && hosts) {
    const path = folder.path ?? folder.name;
    for (const item of extra) {
      if (!item.when({ path, hosts })) continue;
      actions.push({
        id: item.id,
        label: t(item.titleKey),
        icon: <item.icon />,
        onSelect: () => item.run({ path }),
      });
    }
  }
  if (!managed)
    actions.push(
      {
        id: "edit",
        label: smart ? t("smartFolders.edit") : t("hosts.editFolder"),
        icon: <PencilIcon />,
        onSelect: () => onManageFolder(folder),
      },
      {
        id: "delete",
        label: smart ? t("smartFolders.delete") : t("hosts.deleteFolder"),
        icon: <TrashIcon />,
        danger: true,
        onSelect: () => onDeleteFolder(folder),
      },
    );
  return actions;
}

/**
 * Folder row buttons. With a mouse in a wide sidebar they show as icons on
 * hover. In a narrow sidebar, and on touch screens where nothing hovers, they
 * sit in one menu button so the folder name stays readable.
 */
export function FolderActions({ actions }: { actions: RowAction[] }) {
  const buttonClass = `flex items-center justify-center size-6 rounded-control text-fg-dim hover:text-fg ${kit.hover}`;
  return (
    <>
      <span
        data-folder-actions="icons"
        className="hidden items-center gap-1 @sm/frow:group-hover/folder:flex @sm/frow:group-focus-within/folder:flex [@media(hover:none)]:hidden!"
      >
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            title={action.label}
            aria-label={action.label}
            className={`${buttonClass} [&_svg]:size-3 ${action.danger ? "hover:text-error" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              action.onSelect();
            }}
          >
            {action.icon}
          </button>
        ))}
      </span>
      <span
        data-folder-actions="narrow-menu"
        className="hidden group-hover/folder:flex group-focus-within/folder:flex has-[[data-state=open]]:flex @sm/frow:hidden! [@media(hover:none)]:hidden!"
      >
        <RowMenuButton actions={actions} />
      </span>
      <span className="hidden [@media(hover:none)]:flex">
        <RowMenuButton actions={actions} />
      </span>
    </>
  );
}
