import "@/i18n/parts/server-backup";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  deleteServerBackup,
  downloadServerBackup,
  getServerBackups,
  type BackupRun,
  type ServerBackup as Backup,
  type ServerBackupState,
} from "@/api/server-backup-api";
import { SectionHeading } from "@/components/form-row";
import { DownloadIcon, TrashIcon } from "@/components/icons";
import { List, ListRow, ListRowAction } from "@/components/list";
import { AdvancedBlock } from "@/components/section-card";
import { useConfirm } from "@/components/surface/surface-scope";
import { isJobEnded, useAppJobs } from "@/jobs";
import { formatBytes } from "@/lib/format";
import { MoveDatabase } from "./MoveDatabase";
import { Block, Muted, SettingRow } from "../parts";
import { BackupSettings } from "./BackupSettings";

function Results({ history }: { history: BackupRun[] }) {
  const { t, i18n } = useTranslation();
  const outcome = (run: BackupRun) => {
    if (!run.ok && run.copy !== "failed") {
      return t(`serverBackup.problem.${run.problem ?? "failed"}`);
    }
    if (run.copy === "failed") return t("serverBackup.copyFailed");
    return t(
      run.copy === "ok" ? "serverBackup.copied" : "serverBackup.checked",
    );
  };
  return (
    <>
      <SectionHeading title={t("serverBackup.results")} />
      {history.length === 0 && <Muted>{t("serverBackup.noResults")}</Muted>}
      <List label={t("serverBackup.results")}>
        {history.slice(0, 5).map((run) => (
          <ListRow
            key={run.at}
            tone={run.ok ? "success" : "destructive"}
            title={new Date(run.at).toLocaleString(i18n?.language, {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            // The outcome comes first: a phone cuts the end off.
            detail={`${outcome(run)} | ${t(
              run.trigger === "schedule"
                ? "serverBackup.scheduled"
                : "serverBackup.byHand",
            )}`}
          />
        ))}
      </List>
    </>
  );
}

function RestoreSteps() {
  const { t } = useTranslation();
  return (
    <AdvancedBlock title={t("serverBackup.restoreSteps.title")}>
      <ol className="list-decimal p-3 pl-6 text-normal text-fg-dim">
        {["install", "fetch", "choose", "signIn"].map((step) => (
          <li key={step}>{t(`serverBackup.restoreSteps.${step}`)}</li>
        ))}
      </ol>
    </AdvancedBlock>
  );
}

function Backups({
  backups,
  folder,
  onChanged,
}: {
  backups: Backup[];
  folder: string;
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const confirm = useConfirm();

  const download = (name: string) =>
    downloadServerBackup(name).catch(() =>
      toast.error(t("serverBackup.downloadFailed")),
    );

  const remove = async (backup: Backup, when: string) => {
    const ok = await confirm({
      title: t("serverBackup.deleteTitle"),
      description: t("serverBackup.deleteText", { when }),
      confirmLabel: t("common.delete"),
      destructive: true,
    });
    if (!ok) return;
    await deleteServerBackup(backup.name).catch(() =>
      toast.error(t("serverBackup.deleteFailed")),
    );
    onChanged();
  };

  return (
    <>
      {/* The folder can be a long path. */}
      <Muted className="break-words">
        {t("serverBackup.listHint", { folder })}
      </Muted>
      {backups.length === 0 && <Muted>{t("serverBackup.none")}</Muted>}
      <List label={t("serverBackup.list")}>
        {backups.map((backup) => {
          const when = new Date(backup.createdAt).toLocaleString(
            i18n?.language,
            { dateStyle: "medium", timeStyle: "short" },
          );
          return (
            <ListRow
              key={backup.name}
              title={when}
              detail={formatBytes(backup.size)}
              actions={
                <>
                  <ListRowAction
                    label={t("serverBackup.download")}
                    onClick={() => void download(backup.name)}
                  >
                    <DownloadIcon />
                  </ListRowAction>
                  <ListRowAction
                    label={t("common.delete")}
                    onClick={() => void remove(backup, when)}
                  >
                    <TrashIcon />
                  </ListRowAction>
                </>
              }
            />
          );
        })}
      </List>
    </>
  );
}

/** Settings > Data: full backups, on a schedule or by hand. */
export function ServerBackup() {
  const { t } = useTranslation();
  const [state, setState] = React.useState<ServerBackupState | null>(null);
  const [failed, setFailed] = React.useState(false);
  const running = useAppJobs().some(
    (job) => job.kind === "server_backup" && !isJobEnded(job),
  );

  const load = React.useCallback(() => {
    getServerBackups()
      .then((next) => {
        setState(next);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);

  // Again when a backup starts or ends, for the lists and the button.
  React.useEffect(load, [load, running]);

  return (
    <>
      <SettingRow id="data.backup" label={t("settings.data.backup")} wide>
        <Muted>{t("serverBackup.what")}</Muted>
        <p className="text-normal text-warn">{t("serverBackup.warning")}</p>
        {state && (
          <>
            <BackupSettings state={state} running={running} onChanged={load} />
            <Results history={state.history} />
            <RestoreSteps />
          </>
        )}
        {failed && !state && <Muted>{t("serverBackup.loadFailed")}</Muted>}
      </SettingRow>
      {state && (
        <Block title={t("serverBackup.list")}>
          <Backups
            backups={state.backups}
            folder={state.folder}
            onChanged={load}
          />
        </Block>
      )}
      {state && <MoveDatabase database={state.database} />}
    </>
  );
}
