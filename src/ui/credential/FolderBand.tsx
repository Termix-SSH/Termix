import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  renameCredentialFolder,
  updateCredential,
} from "@/api/credentials-api";
import { ActionBandForm } from "@/components/action-band";
import { credentialsChanged } from "@/lib/change-events";

/** Credentials that move to a folder, or a folder that gets a new name. */
export type FolderChange = { ids: string[]; folder: string } | { from: string };

export function FolderBand({
  change,
  folders,
  onRenamed,
  onClose,
}: {
  change: FolderChange;
  folders: string[];
  onRenamed: (from: string, to: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const moving = "ids" in change;
  const [value, setValue] = useState(moving ? change.folder : change.from);
  const name = value.trim();

  const save = async () => {
    // Closed first, so a second click can not run it again.
    onClose();
    if (moving) {
      let failed = 0;
      for (const id of change.ids) {
        try {
          await updateCredential(Number(id), { folder: name });
        } catch {
          failed++;
        }
      }
      if (failed) toast.error(t("credentials.failedToMoveCredential"));
    } else {
      try {
        await renameCredentialFolder(change.from, name);
        onRenamed(change.from, name);
      } catch {
        toast.error(t("credentials.failedToRenameFolder"));
      }
    }
    credentialsChanged.notify();
  };

  return (
    <ActionBandForm
      label={
        moving
          ? t("credentials.moveCount", { count: change.ids.length })
          : t("credentials.renameFolderNamed", { name: change.from })
      }
      placeholder={moving ? t("hostsPage.noFolder") : undefined}
      suggestions={moving ? folders : undefined}
      value={value}
      onChange={setValue}
      canSave={moving || !!name}
      onSave={() => void save()}
      onCancel={onClose}
    />
  );
}
