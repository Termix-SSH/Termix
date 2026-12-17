import React, { useState, useEffect } from "react";
import { Input } from "@/components/input";
import { Label } from "@/components/label";
import { InlineView } from "@/components/surface/surface-scope";
import { FormFooter } from "@/components/list-kit";
import { PackageIcon } from "@/components/icons";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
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
      <p className="text-small text-fg-dim">
        {t("fileManager.compressFilesDesc", { count: fileNames.length })}
      </p>
      <div className="py-4 flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <Label
            className="text-small font-strong text-fg-dim"
            htmlFor="archiveName"
          >
            {t("fileManager.archiveName")}
          </Label>
          <Input
            id="archiveName"
            value={archiveName}
            onChange={(e) => setArchiveName(e.target.value)}
            placeholder={t("fileManager.enterArchiveName")}
            className={`rounded-none text-small ${kit.hoverFill} ${kit.lineColor}`}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleCompress();
              }
            }}
          />
        </div>

        <div className="flex flex-col gap-1">
          <Label className="text-small font-strong text-fg-dim">
            {t("fileManager.compressionFormat")}
          </Label>
          <div className="grid grid-cols-3 gap-1">
            {formats.map((f) => (
              <button
                key={f}
                onClick={() => setFormat(f)}
                className={`py-2 text-small font-strong ${kit.lineBox} ${
                  format === f
                    ? `text-accent ${kit.selected} ${kit.pickedColor}`
                    : `text-fg-dim hover:text-fg ${kit.lineColor} ${kit.hover}`
                }`}
              >
                .{f}
              </button>
            ))}
          </div>
        </div>

        <div className={`rounded-none p-3 ${kit.hoverFill} ${kit.lineBox}`}>
          <p className="text-small font-strong text-fg-dim mb-2">
            {t("fileManager.selectedFiles")}:
          </p>
          <ul className="text-small space-y-1">
            {fileNames.slice(0, 5).map((name, index) => (
              <li key={index} className="truncate text-fg font-strong">
                {name}
              </li>
            ))}
            {fileNames.length > 5 && (
              <li className="text-fg-dim">
                {t("fileManager.andMoreFiles", {
                  count: fileNames.length - 5,
                })}
              </li>
            )}
          </ul>
        </div>
      </div>
    </InlineView>
  );
}
