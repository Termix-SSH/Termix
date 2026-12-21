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
import { FormFooter, FormRow } from "@/components/form-row";
import { InlineView, useConfirm } from "@/components/surface/surface-scope";
import { Input } from "@/components/input";
import { LoadingState } from "@/components/loading-state";
import {
  NumberField,
  SelectField,
  SwitchRow,
  TextField,
} from "@/components/form-fields";
import { SectionCard } from "@/components/section-card";
import { getErrorMessage } from "@/lib/error-message";

type Schedule = "off" | "daily" | "weekly";

interface Config {
  accountId: number;
  bucket: string;
  prefix: string;
  schedule: Schedule;
  hour: number;
  keep: number;
  hasPassphrase: boolean;
  lastRunAt: string | null;
  lastStatus: "success" | "failed" | null;
  lastError: string | null;
  nextRunAt: string | null;
}

interface State {
  available: boolean;
  config: Config | null;
  accounts: Array<{ id: number; name: string }>;
}

interface BackupFile {
  key: string;
  size: number;
  modifiedAt: string | null;
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString() : "";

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
  const [state, setState] = useState<State | null>(null);
  const [buckets, setBuckets] = useState<string[]>([]);
  const [accountId, setAccountId] = useState(0);
  const [bucket, setBucket] = useState("");
  const [prefix, setPrefix] = useState("termix");
  const [schedule, setSchedule] = useState<Schedule>("daily");
  const [hour, setHour] = useState(3);
  const [keep, setKeep] = useState(14);
  const [passphrase, setPassphrase] = useState("");
  const [files, setFiles] = useState<BackupFile[] | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState(false);

  const loadFiles = useCallback(async () => {
    try {
      setFiles(
        (await api.get<{ files: BackupFile[] }>("/backup/files")).data.files,
      );
    } catch {
      setFiles([]);
    }
  }, [api]);

  const load = useCallback(async () => {
    const { data } = await api.get<State>("/backup");
    setState(data);
    if (data.config) {
      setAccountId(data.config.accountId);
      setBucket(data.config.bucket);
      setPrefix(data.config.prefix.replace(/\/$/, ""));
      setSchedule(data.config.schedule);
      setHour(data.config.hour);
      setKeep(data.config.keep);
      void loadFiles();
    } else if (data.accounts[0]) {
      setAccountId(data.accounts[0].id);
    }
  }, [api, loadFiles]);

  const start = useCallback(() => {
    setFailed(false);
    void load().catch((e) => {
      setFailed(true);
      toast.error(getErrorMessage(e, t("backup.loadFailed")));
    });
  }, [load, t]);

  useEffect(() => start(), [start]);

  useEffect(() => {
    if (!accountId) return;
    void api
      .get<{ buckets: string[] }>(`/backup/buckets?accountId=${accountId}`)
      .then(({ data }) => setBuckets(data.buckets))
      .catch(() => setBuckets([]));
  }, [api, accountId]);

  const config = state?.config ?? null;
  const canSave =
    accountId > 0 &&
    !!bucket &&
    (passphrase.length >= 8 || (!!config?.hasPassphrase && !passphrase)) &&
    !saving;

  async function save() {
    setSaving(true);
    try {
      await api.put("/backup", {
        accountId,
        bucket,
        prefix,
        schedule,
        hour,
        keep,
        passphrase,
      });
      setPassphrase("");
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

  const ready = !failed && !!state?.available && state.accounts.length > 0;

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
      ) : !state ? (
        <LoadingState compact />
      ) : !state.available ? (
        <EmptyState icon={CloudIcon} title={t("backup.needsStorage")} />
      ) : state.accounts.length === 0 ? (
        <EmptyState icon={CloudIcon} title={t("backup.noAccounts")} />
      ) : (
        <>
          <SectionCard
            title={t("backup.where")}
            icon={<CloudIcon />}
            help={{ core: "importExport" }}
          >
            <SelectField
              label={t("backup.account")}
              value={accountId ? String(accountId) : ""}
              onChange={(value) => {
                setAccountId(Number(value));
                setBucket("");
              }}
              options={state.accounts.map((a) => ({
                value: String(a.id),
                label: a.name,
              }))}
            />
            <SelectField
              label={t("backup.bucket")}
              value={bucket}
              placeholder={t("backup.pickBucket")}
              onChange={setBucket}
              options={buckets.map((name) => ({ value: name, label: name }))}
            />
            <TextField
              label={t("backup.folder")}
              value={prefix}
              placeholder="termix"
              onChange={setPrefix}
            />
          </SectionCard>

          <SectionCard title={t("backup.when")} icon={<ClockIcon />}>
            <SelectField
              label={t("backup.schedule")}
              value={schedule}
              onChange={(value) => setSchedule(value as Schedule)}
              options={[
                { value: "off", label: t("backup.scheduleOff") },
                { value: "daily", label: t("backup.scheduleDaily") },
                { value: "weekly", label: t("backup.scheduleWeekly") },
              ]}
            />
            <NumberField
              label={t("backup.hour")}
              hint={t("backup.hourHint")}
              value={hour}
              min={0}
              max={23}
              disabled={schedule === "off"}
              onChange={(value) =>
                setHour(Math.min(23, Math.max(0, Math.floor(value) || 0)))
              }
            />
            <NumberField
              label={t("backup.keep")}
              value={keep}
              min={1}
              max={365}
              onChange={(value) =>
                setKeep(Math.min(365, Math.max(1, Math.floor(value) || 1)))
              }
            />
            <FormRow
              label={t("backup.passphrase")}
              hint={t("backup.passphraseHint")}
              error={config?.lastError ?? undefined}
            >
              <Input
                type="password"
                autoComplete="new-password"
                value={passphrase}
                placeholder={
                  config?.hasPassphrase ? t("backup.passphraseKept") : ""
                }
                onChange={(e) => setPassphrase(e.target.value)}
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
