import { type Host, type HostFolder } from "@/types/ui-types";
import { useFolderMenuItems } from "@/registry/host-contributions";
import { useTranslation } from "@/app-api";
import {
  FileDirectoryOpenFillIcon,
  KeyIcon,
  PencilIcon,
  ShareAndroidIcon,
  SlidersIcon,
  TrashIcon,
} from "@/components/icons";
import type { RowAction } from "@/components/row-actions";

/** What a folder's buttons and its right click menu offer. */
export function useFolderActions({
  folder,
  smart,
  managed,
  foreign,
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
  /** Only holds hosts other people shared. */
  foreign?: boolean;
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
  if (onShareFolder && !smart && !foreign)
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
  if (!smart && !foreign)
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
  if (!managed && !foreign)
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
