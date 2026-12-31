import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useTabs, useTranslation } from "@/app-api";
import { renameFolder, updateFolderMetadata } from "@/api/credentials-api";
import { useConfirm } from "@/components/surface/surface-hooks";
import { requestShare } from "@/hosts/page-requests";
import { hostsChanged } from "@/lib/change-events";
import { resolveHostTabType } from "@/registry/host-connection-tabs";
import { folderHostCount } from "@/sidebar/tree/FolderItem/folder-host-count";
import { deleteHostFolder } from "@/trash/delete";
import type { Host, HostFolder, TabType } from "@/types/ui-types";
import { collectAllHosts } from "./visible-rows";

export interface FolderValues {
  name: string;
  color: string;
  icon: string;
  credentialId: number | null;
  localOnly: boolean;
}

interface FolderDialog {
  mode: "create" | "edit";
  folder?: HostFolder;
  parent?: string;
}

const pathOf = (folder: HostFolder) => folder.path ?? folder.name;

/** The path a saved folder dialog writes to. */
function savedPath(dialog: FolderDialog | null, name: string): string {
  let parent = dialog?.parent ?? "";
  if (dialog?.folder) {
    const old = pathOf(dialog.folder);
    const cut = old.lastIndexOf(" / ");
    parent = cut === -1 ? "" : old.slice(0, cut);
  }
  return parent ? `${parent} / ${name}` : name;
}

/** What a folder row's menu does, and the create and edit dialog. */
export function useFolderActions({
  onSmartFolder,
  onOpenTab,
}: {
  onSmartFolder?: (id: number, action: "edit" | "delete") => void;
  onOpenTab: (host: Host, type: TabType) => void;
}) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const confirm = useConfirm();
  const [dialog, setDialog] = useState<FolderDialog | null>(null);

  useEffect(() => {
    const create = (event: Event) =>
      setDialog({
        mode: "create",
        parent: (event as CustomEvent<string>).detail,
      });
    window.addEventListener("hosts:create-folder", create);
    return () => window.removeEventListener("hosts:create-folder", create);
  }, []);

  const save = async (value: FolderValues) => {
    const old = dialog?.folder && pathOf(dialog.folder);
    const path = savedPath(dialog, value.name);
    try {
      if (old && path !== old) await renameFolder(old, path);
      await updateFolderMetadata(
        path,
        value.color,
        value.icon,
        value.credentialId,
        value.localOnly,
      );
      toast.success(t("hosts.folderSaved"));
    } catch {
      toast.error(t("hosts.failedToSaveFolder"));
    }
    // A rename may have been saved even when the rest was not.
    hostsChanged.notify();
  };

  return {
    dialog,
    close: () => setDialog(null),
    save,
    manage: (folder: HostFolder) => {
      if (folder.smartId !== undefined) onSmartFolder?.(folder.smartId, "edit");
      else setDialog({ mode: "edit", folder });
    },
    remove: (folder: HostFolder) => {
      if (folder.smartId !== undefined)
        onSmartFolder?.(folder.smartId, "delete");
      else
        void deleteHostFolder(confirm, {
          path: pathOf(folder),
          name: folder.name,
          hosts: folderHostCount(folder),
        });
    },
    share: (folder: HostFolder) => {
      requestShare({ folder: pathOf(folder) });
      tabs.openSingletonTab("hosts");
    },
    openAll: (folder: HostFolder) => {
      for (const host of collectAllHosts(folder.children)) {
        const type = resolveHostTabType(host);
        if (type) onOpenTab(host, type);
      }
    },
  };
}

export type FolderActions = ReturnType<typeof useFolderActions>;
