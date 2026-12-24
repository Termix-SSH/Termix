import { timeZone } from "@/lib/format";
import { formatDateTime } from "@/lib/format";
import { asLocalJob } from "@/jobs";
import { useCallback, useEffect, useState } from "react";
import {
  ClockIcon,
  CloudIcon,
  HistoryIcon,
  PackageIcon,
  UploadIcon,
} from "@/components/icons";
import { EmptyState } from "@/components/empty-state";
import { toast } from "sonner";
import { useTranslation, type PluginApiClient } from "@/app-api";
import { Button } from "@/components/button";
import { List, ListRow } from "@/components/list";
import { ErrorLine, FormFooter, FormRow } from "@/components/form-row";
import { InlineView } from "@/components/surface/surface-scope";
import { useConfirm } from "@/components/surface/surface-hooks";
import { PasswordInput } from "@/components/password-input";
import { Switch } from "@/components/switch";
import { LoadingState } from "@/components/loading-state";
import {
  NumberField,
  SelectField,
  SwitchRow,
  TextAreaField,
  TextField,
} from "@/components/form-fields";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { hourOptions, pathStyleFor, zoneOptions } from "@/lib/backup-fields";
import { getErrorMessage } from "@/lib/error-message";

type Schedule = "off" | "daily" | "weekly";

interface Bucket {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  pathStyle: boolean;
  accessKeyId: string;
  ca: string | null;
}

interface Config {
  s3: Bucket | null;
  schedule: Schedule;
  hour: number;
  zone: string;
  keep: number;
  hasPassphrase: boolean;
  lastRunAt: string | null;
  lastStatus: "success" | "failed" | null;
  lastError: string | null;
  nextRunAt: string | null;
}

interface BackupFile {
  key: string;
  size: number;
  modifiedAt: string | null;
}

const when = (iso: string | null) => (iso ? formatDateTime(iso) : "");

/** What the fields hold; secrets are only sent when typed. */
const formOf = (config: Config | null) => ({
  endpoint: config?.s3?.endpoint ?? "",
  region: config?.s3?.region ?? "",
  bucket: config?.s3?.bucket ?? "",
  prefix: config?.s3?.prefix ?? "termix/",
  pathStyle: (config?.s3?.pathStyle ?? null) as boolean | null,
  accessKeyId: config?.s3?.accessKeyId ?? "",
  secretAccessKey: "",
  ca: config?.s3?.ca ?? "",
  schedule: (config?.schedule ?? "daily") as Schedule,
  hour: config?.hour ?? 3,
  // A new setup runs on the clock of whoever makes it.
  zone: config?.zone ?? timeZone(),
  keep: config?.keep ?? 14,
  passphrase: "",
});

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
  const confirm = useConfirm();
  const [config, setConfig] = useState<Config | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState(() => formOf(null));
  const [files, setFiles] = useState<BackupFile[] | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);

  const set = <K extends keyof ReturnType<typeof formOf>>(
    key: K,
    value: ReturnType<typeof formOf>[K],
  ) => setForm((current) => ({ ...current, [key]: value }));

  const loadFiles = useCallback(async () => {
    try {
      setFiles(
        (await api.get<{ files: BackupFile[] }>("/backup/files")).data.files,
      );
    } catch (e) {
      setFiles([]);
      toast.error(getErrorMessage(e, t("backup.listFailed")));
    }
  }, [api, t]);

  const load = useCallback(async () => {
    const { data } = await api.get<{ config: Config | null }>("/backup");
    setConfig(data.config);
    setForm(formOf(data.config));
    setLoaded(true);
    if (data.config) void loadFiles();
  }, [api, loadFiles]);

  const start = useCallback(() => {
    setFailed(false);
    void load().catch((e) => {
      setFailed(true);
      toast.error(getErrorMessage(e, t("backup.loadFailed")));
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
      toast.error(getErrorMessage(e, t("backup.saveFailed")));
    } finally {
      setSaving(false);
    }
  }

  async function runNow() {
    setRunning(true);
    try {
      const { data } = await api.post<{ hosts: number }>("/backup/run");
      toast.success(t("backup.done", { count: data.hosts }));
      await load();
    } catch (e) {
      toast.error(getErrorMessage(e, t("backup.runFailed")));
    } finally {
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
          failed: number;
        }>("/backup/restore", { key: file.key, overwrite }),
      );
      toast.success(
        t("backup.restored", {
          added: data.success,
          updated: data.updated,
          failed: data.failed,
        }),
      );
      onRestored();
    } catch (e) {
      toast.error(getErrorMessage(e, t("backup.restoreFailed")));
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
          <SectionCard
            title={t("backup.where")}
            icon={<CloudIcon />}
            help={{ core: "importExport" }}
          >
            <TextField
              label={t("backup.endpoint")}
              hint={t("backup.endpointHint")}
              value={form.endpoint}
              placeholder="https://minio.example.com:9000"
              onChange={(value) => set("endpoint", value)}
            />
            <TextField
              label={t("backup.region")}
              value={form.region}
              placeholder="us-east-1"
              onChange={(value) => set("region", value)}
            />
            <TextField
              label={t("backup.bucket")}
              value={form.bucket}
              onChange={(value) => set("bucket", value)}
            />
            <TextField
              label={t("backup.folder")}
              value={form.prefix}
              placeholder="termix/"
              onChange={(value) => set("prefix", value)}
            />
            <TextField
              label={t("backup.accessKey")}
              value={form.accessKeyId}
              onChange={(value) => set("accessKeyId", value)}
            />
            <FormRow
              label={t("backup.secretKey")}
              hint={config?.s3 ? t("backup.secretKept") : undefined}
            >
              <PasswordInput
                autoComplete="new-password"
                value={form.secretAccessKey}
                placeholder={config?.s3 ? "••••••••" : undefined}
                onChange={(e) => set("secretAccessKey", e.target.value)}
              />
            </FormRow>
            <AdvancedBlock>
              <div className="flex flex-col gap-3 p-3">
                <FormRow label={t("backup.pathStyle")}>
                  <Switch
                    checked={pathStyleFor(form.endpoint, form.pathStyle)}
                    onCheckedChange={(value) => set("pathStyle", value)}
                  />
                </FormRow>
                <TextAreaField
                  label={t("backup.ca")}
                  hint={t("backup.caHint")}
                  mono
                  value={form.ca}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  onChange={(value) => set("ca", value)}
                />
              </div>
            </AdvancedBlock>
          </SectionCard>

          <SectionCard title={t("backup.when")} icon={<ClockIcon />}>
            <SelectField
              label={t("backup.schedule")}
              value={form.schedule}
              onChange={(value) => set("schedule", value)}
              options={[
                { value: "off", label: t("backup.scheduleOff") },
                { value: "daily", label: t("backup.scheduleDaily") },
                { value: "weekly", label: t("backup.scheduleWeekly") },
              ]}
            />
            {form.schedule !== "off" && (
              <>
                <SelectField
                  label={t("backup.hour")}
                  value={String(form.hour)}
                  onChange={(value) => set("hour", Number(value))}
                  options={hourOptions()}
                />
                <SelectField
                  label={t("backup.zone")}
                  value={form.zone}
                  onChange={(value) => set("zone", value)}
                  options={zoneOptions(form.zone)}
                />
              </>
            )}
            <NumberField
              label={t("backup.keep")}
              value={form.keep}
              min={1}
              max={365}
              onChange={(value) =>
                set("keep", Math.min(365, Math.max(1, Math.floor(value) || 1)))
              }
            />
            <FormRow
              label={t("backup.passphrase")}
              hint={t("backup.passphraseHint")}
            >
              <PasswordInput
                autoComplete="new-password"
                value={form.passphrase}
                placeholder={
                  config?.hasPassphrase ? t("backup.passphraseKept") : ""
                }
                onChange={(e) => set("passphrase", e.target.value)}
              />
            </FormRow>
          </SectionCard>

          {config && (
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
          )}
        </>
      )}
    </InlineView>
  );
}
