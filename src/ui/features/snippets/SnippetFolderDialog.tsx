import { useState } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { FormFooter } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { FOLDER_COLORS } from "@/theme/picker-colors";
import { FolderIcon } from "./folder-icons";
import { FOLDER_ICONS, type FolderIconId, type SnippetFolder } from "./types";

export interface FolderFormValues {
  name: string;
  color: string;
  icon: FolderIconId;
}

/** Add or edit a folder: its name, color and icon. */
export function SnippetFolderDialog({
  folder,
  onClose,
  onSave,
}: {
  /** The folder being edited, or null to create one. */
  folder: Pick<SnippetFolder, "name" | "color" | "icon"> | null;
  onClose: () => void;
  onSave: (values: FolderFormValues) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(folder?.name ?? "");
  const [color, setColor] = useState<string>(folder?.color ?? FOLDER_COLORS[0]);
  const [icon, setIcon] = useState<FolderIconId>(
    (folder?.icon as FolderIconId) ?? "folder",
  );
  const [saving, setSaving] = useState(false);
  const isEdit = folder !== null;

  async function handleSave() {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave({ name: name.trim(), color, icon });
    } finally {
      setSaving(false);
    }
  }

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(isEdit ? "editFolderTitle" : "createFolderTitle")}
      footer={
        <FormFooter
          saving={saving}
          disabled={!name.trim()}
          onCancel={onClose}
          onSave={() => void handleSave()}
          saveLabel={t(isEdit ? "saveFolderButton" : "createFolderButton")}
        />
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <p className="text-small text-fg-dim">
          {t(isEdit ? "editFolderDescription" : "createFolderDescription")}
        </p>
        <FormRow label={t("folderNameLabel")} htmlFor="snippet-folder-name">
          <Input
            id="snippet-folder-name"
            autoFocus
            value={name}
            placeholder={t("folderNamePlaceholder")}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleSave();
            }}
          />
        </FormRow>
        <FormRow label={t("folderColorLabel")}>
          <div role="group" className="flex flex-wrap gap-1">
            {FOLDER_COLORS.map((c) => (
              <IconButton
                key={c}
                label={c}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
              >
                <FolderIcon icon={icon} style={{ color: c }} />
              </IconButton>
            ))}
          </div>
        </FormRow>
        <FormRow label={t("folderIconLabel")}>
          <div role="group" className="flex flex-wrap gap-1">
            {FOLDER_ICONS.map((id) => (
              <IconButton
                key={id}
                label={id}
                aria-pressed={icon === id}
                onClick={() => setIcon(id)}
              >
                <FolderIcon icon={id} style={{ color }} />
              </IconButton>
            ))}
          </div>
        </FormRow>
      </div>
    </InlineView>
  );
}
