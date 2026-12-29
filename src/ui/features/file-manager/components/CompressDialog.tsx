import { useState, useEffect } from "react";
import { Input } from "@/components/input";
import { SectionCard } from "@/components/section-card";
import { Select } from "@/components/select";
import { InlineView } from "@/components/surface/surface-scope";
import { FormFooter, FormRow } from "@/components/form-row";
import { PackageIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

interface CompressDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileNames: string[];
  onCompress: (archiveName: string, format: string) => void;
}

export function CompressDialog({
  open,
  onOpenChange,
  fileNames,
  onCompress,
}: CompressDialogProps) {
  const { t } = useTranslation();
  const [archiveName, setArchiveName] = useState("");
  const [format, setFormat] = useState("zip");

  useEffect(() => {
    if (open && fileNames.length > 0) {
      if (fileNames.length === 1) {
        const baseName = fileNames[0].replace(/\.[^/.]+$/, "");
        setArchiveName(baseName);
      } else {
        setArchiveName("archive");
      }
    }
  }, [open, fileNames]);

  const handleCompress = () => {
    if (!archiveName.trim()) return;

    let finalName = archiveName.trim();
    const extensions: Record<string, string> = {
      zip: ".zip",
      "tar.gz": ".tar.gz",
      "tar.bz2": ".tar.bz2",
      "tar.xz": ".tar.xz",
      tar: ".tar",
      "7z": ".7z",
    };

    const expectedExtension = extensions[format];
    if (expectedExtension && !finalName.endsWith(expectedExtension)) {
      finalName += expectedExtension;
    }

    onCompress(finalName, format);
    onOpenChange(false);
  };

  const formats = ["zip", "tar.gz", "tar.bz2", "tar.xz", "tar", "7z"] as const;

  return (
    <InlineView
      open={open}
      onOpenChange={onOpenChange}
      icon={<PackageIcon className="size-4" />}
      title={t("fileManager.compressFiles")}
      footer={
        <FormFooter
          onCancel={() => onOpenChange(false)}
          onSave={() => void handleCompress()}
          saveLabel={t("fileManager.compress")}
          disabled={!archiveName.trim()}
        />
      }
    >
      <SectionCard
        title={t("fileManager.compressFilesDesc", { count: fileNames.length })}
      >
        <FormRow label={t("fileManager.archiveName")} htmlFor="archiveName">
          <Input
            id="archiveName"
            value={archiveName}
            onChange={(e) => setArchiveName(e.target.value)}
            placeholder={t("fileManager.enterArchiveName")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleCompress();
              }
            }}
          />
        </FormRow>
        <FormRow label={t("fileManager.compressionFormat")}>
          <Select
            value={format}
            onValueChange={setFormat}
            options={formats.map((value) => ({ value, label: "." + value }))}
          />
        </FormRow>
        <FormRow label={t("fileManager.selectedFiles")}>
          <ul className="max-h-dialog overflow-y-auto text-small">
            {fileNames.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </FormRow>
      </SectionCard>
    </InlineView>
  );
}
