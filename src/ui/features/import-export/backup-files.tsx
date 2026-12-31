import { useState } from "react";
import { toast } from "sonner";
import { HistoryIcon, PackageIcon, UploadIcon } from "@/components/icons";
import { useTranslation, type PluginApiClient } from "@/app-api";
import { Button } from "@/components/button";
import { List, ListRow } from "@/components/list";
import { useConfirm } from "@/components/surface/surface-hooks";
import { LoadingState } from "@/components/loading-state";
import { SwitchRow } from "@/components/form-fields";
import { SectionCard } from "@/components/section-card";
import { asLocalJob } from "@/jobs";
import { getErrorMessage } from "@/lib/error-message";
import { when, type BackupFile } from "./backup-form";

/** Backs up now, lists what is in the bucket and restores from it. */
export function BackupFiles({
  api,
  files,
  passphrase,
  onRan,
  onRestored,
}: {
  api: PluginApiClient;
  /** Null while they are read. */
  files: BackupFile[] | null;
  /** Typed in the form, for a backup made with another one. */
  passphrase: string;
  onRan: () => Promise<void>;
  onRestored: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [overwrite, setOverwrite] = useState(false);
  const [running, setRunning] = useState(false);

  async function runNow() {
    setRunning(true);
    try {
      const { data } = await api.post<{ hosts: number }>("/backup/run");
      toast.success(t("backup.done", { count: data.hosts }));
    } catch (e) {
      toast.error(getErrorMessage(e, t("backup.runFailed")));
    } finally {
      // A failed run is saved too, so the status is read again either way.
      await onRan().catch(() => {});
      setRunning(false);
    }
  }

  async function restore(file: BackupFile) {
    const ok = await confirm({
      title: t("backup.restoreTitle"),
      description: t(
        overwrite ? "backup.restoreDescOverwrite" : "backup.restoreDesc",
        { when: when(file.modifiedAt) || file.key },
      ),
      confirmLabel: t("backup.restore"),
    });
    if (!ok) return;
    try {
      const { data } = await asLocalJob("jobs.title.restore", () =>
        api.post<{
          success: number;
          updated: number;
          skipped: number;
          failed: number;
        }>("/backup/restore", {
          key: file.key,
          overwrite,
          passphrase: passphrase || undefined,
        }),
      );
      toast.success(
        t("backup.restored", {
          added: data.success,
          updated: data.updated,
          skipped: data.skipped,
          failed: data.failed,
        }),
      );
      onRestored();
    } catch (e) {
      toast.error(getErrorMessage(e, t("backup.restoreFailed")));
    }
  }

  return (
    <SectionCard
      title={t("backup.files")}
      icon={<HistoryIcon />}
      actions={
        <Button busy={running} onClick={() => void runNow()}>
          <UploadIcon />
          {running ? t("backup.running") : t("backup.runNow")}
        </Button>
      }
    >
      <SwitchRow
        label={t("backup.overwrite")}
        description={t("backup.overwriteHint")}
        checked={overwrite}
        onChange={setOverwrite}
      />
      {!files ? (
        <LoadingState compact />
      ) : (
        <List
          empty={
            <p className="px-3 py-2 text-small text-fg-dim">
              {t("backup.noFiles")}
            </p>
          }
        >
          {files.map((file) => (
            <ListRow
              key={file.key}
              icon={<PackageIcon className="size-icon" />}
              title={when(file.modifiedAt) || file.key}
              meta={file.key}
              trailing={
                <Button onClick={() => void restore(file)}>
                  {t("backup.restore")}
                </Button>
              }
            />
          ))}
        </List>
      )}
    </SectionCard>
  );
}
