import { useCallback, useEffect, useState } from "react";
import { CloudIcon } from "@/components/icons";
import { EmptyState } from "@/components/empty-state";
import { toast } from "sonner";
import { useTranslation, type PluginApiClient } from "@/app-api";
import { Button } from "@/components/button";
import { ErrorLine, FormFooter } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { LoadingState } from "@/components/loading-state";
import { pathStyleFor } from "@/lib/backup-fields";
import { apiErrorMessage } from "@/lib/error-message";
import { BackupFiles } from "./backup-files";
import {
  formOf,
  when,
  type BackupFile,
  type Config,
  type SetField,
} from "./backup-form";
import { BucketSection, ScheduleSection } from "./backup-sections";

/** Backs the user's hosts up to a bucket on a schedule, and restores them. */
export function BackupView({
  api,
  onClose,
  onRestored,
}: {
  api: PluginApiClient;
  onClose: () => void;
  onRestored: () => void;
}) {
  const { t } = useTranslation();
  const [config, setConfig] = useState<Config | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState(() => formOf(null));
  const [files, setFiles] = useState<BackupFile[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const set: SetField = (key, value) =>
    setForm((current) => ({ ...current, [key]: value }));

  const loadFiles = useCallback(async () => {
    try {
      setFiles(
        (await api.get<{ files: BackupFile[] }>("/backup/files")).data.files,
      );
    } catch (e) {
      setFiles([]);
      toast.error(apiErrorMessage(e, t("backup.listFailed")));
    }
  }, [api, t]);

  /** The saved setup and its files. Leaves what is typed in the fields. */
  const refresh = useCallback(async () => {
    const { data } = await api.get<{ config: Config | null }>("/backup");
    setConfig(data.config);
    if (data.config) void loadFiles();
    return data.config;
  }, [api, loadFiles]);

  const load = useCallback(async () => {
    setForm(formOf(await refresh()));
    setLoaded(true);
  }, [refresh]);

  const start = useCallback(() => {
    setFailed(false);
    void load().catch((e) => {
      setFailed(true);
      toast.error(apiErrorMessage(e, t("backup.loadFailed")));
    });
  }, [load, t]);

  useEffect(() => start(), [start]);

  const sameKey =
    !!config?.s3 &&
    config.s3.endpoint === form.endpoint.trim() &&
    config.s3.accessKeyId === form.accessKeyId.trim();
  const canSave =
    !!form.bucket.trim() &&
    !!form.accessKeyId.trim() &&
    (!!form.secretAccessKey || sameKey) &&
    (form.passphrase.length >= 8 ||
      (!!config?.hasPassphrase && !form.passphrase)) &&
    !saving;

  async function save() {
    setSaving(true);
    try {
      const { schedule, hour, zone, keep, passphrase, ...s3 } = form;
      await api.put("/backup", {
        s3: { ...s3, pathStyle: pathStyleFor(s3.endpoint, s3.pathStyle) },
        schedule,
        hour,
        zone,
        keep,
        passphrase,
      });
      toast.success(t("backup.saved"));
      await load();
    } catch (e) {
      toast.error(apiErrorMessage(e, t("backup.saveFailed")));
    } finally {
      setSaving(false);
    }
  }

  const ready = !failed && loaded;

  return (
    <InlineView
      open
      onOpenChange={(open) => !open && onClose()}
      icon={<CloudIcon className="size-icon" />}
      title={t("backup.title")}
      status={
        config?.lastRunAt
          ? t(
              config.lastStatus === "failed"
                ? "backup.lastFailed"
                : "backup.lastGood",
              { when: when(config.lastRunAt) },
            )
          : undefined
      }
      footer={
        ready && (
          <FormFooter
            onCancel={onClose}
            onSave={() => void save()}
            saving={saving}
            disabled={!canSave}
            saveLabel={t("backup.save")}
            cancelLabel={t("backup.close")}
          />
        )
      }
    >
      {failed ? (
        <EmptyState
          icon={CloudIcon}
          title={t("backup.loadFailed")}
          action={<Button onClick={start}>{t("backup.retry")}</Button>}
        />
      ) : !loaded ? (
        <LoadingState compact />
      ) : (
        <>
          {config?.lastError && <ErrorLine>{config.lastError}</ErrorLine>}
          <BucketSection config={config} form={form} set={set} />
          <ScheduleSection config={config} form={form} set={set} />
          {config && (
            <BackupFiles
              api={api}
              files={files}
              passphrase={form.passphrase}
              onRan={async () => {
                await refresh();
              }}
              onRestored={onRestored}
            />
          )}
        </>
      )}
    </InlineView>
  );
}
