import "@/i18n/parts/server-backup";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import {
  deleteServerBackup,
  downloadServerBackup,
  getServerBackups,
  startServerBackup,
  type ServerBackup as Backup,
  type ServerBackupState,
} from "@/api/server-backup-api";
import { requestStepUp } from "@/auth/StepUpPrompt";
import { Button } from "@/components/button";
import { FormActions, FormRow } from "@/components/form-row";
import { DownloadIcon, TrashIcon } from "@/components/icons";
import { List, ListRow, ListRowAction } from "@/components/list";
import { Facts } from "@/components/panel-layout";
import { PasswordInput } from "@/components/password-input";
import { useConfirm } from "@/components/surface/surface-scope";
import { Switch } from "@/components/switch";
import { isJobEnded, useAppJobs } from "@/jobs";
import { formatBytes } from "@/lib/format";
import { Block, Muted, SettingRow } from "../parts";

const MIN_PASSPHRASE = 12;

/** What the server says when it wants to know it is really you. */
const REFUSED: Record<string, string> = {
  PASSWORD_REQUIRED: "serverBackup.passwordNeeded",
  WRONG_PASSWORD: "serverBackup.wrongPassword",
};

const FAILED: Record<string, string> = {
  SIGN_IN_AGAIN: "serverBackup.signInAgain",
  STEP_UP_REQUIRED: "serverBackup.secondFactorNeeded",
  PASSPHRASE_LENGTH: "serverBackup.passphraseShort",
  busy: "serverBackup.busy",
  noSpace: "serverBackup.noSpace",
};

function NewBackup({
  state,
  running,
  onStarted,
}: {
  state: ServerBackupState;
  running: boolean;
  onStarted: () => void;
}) {
  const { t } = useTranslation();
  const [passphrase, setPassphrase] = React.useState("");
  const [again, setAgain] = React.useState("");
  const [recordings, setRecordings] = React.useState(false);
  const [outsideKeys, setOutsideKeys] = React.useState(false);
  const [password, setPassword] = React.useState<string | null>(null);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [tried, setTried] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const short = passphrase.length < MIN_PASSPHRASE;
  const mismatch = again !== passphrase;

  const start = async (afterStepUp = false): Promise<void> => {
    try {
      await startServerBackup({
        passphrase,
        recordings,
        outsideKeys,
        ...(password ? { currentPassword: password } : {}),
      });
      setPassphrase("");
      setAgain("");
      setPassword(null);
      setTried(false);
      onStarted();
    } catch (error) {
      const code = (error instanceof ApiError && error.code) || "";
      if (code === "STEP_UP_REQUIRED" && !afterStepUp) {
        if (await requestStepUp()) await start(true);
        return;
      }
      if (REFUSED[code]) {
        setPassword((current) => current ?? "");
        setPasswordError(t(REFUSED[code]));
        return;
      }
      const tooMany = error instanceof ApiError && error.status === 429;
      toast.error(
        t(
          tooMany
            ? "serverBackup.tooMany"
            : (FAILED[code] ?? "serverBackup.startFailed"),
          { min: MIN_PASSPHRASE },
        ),
      );
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setTried(true);
    setPasswordError(null);
    if (short || mismatch) return;
    setBusy(true);
    try {
      await start();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <FormRow
        label={t("serverBackup.passphrase")}
        htmlFor="backup-passphrase"
        hint={t("serverBackup.passphraseHint", { min: MIN_PASSPHRASE })}
        error={
          tried && short
            ? t("serverBackup.passphraseShort", { min: MIN_PASSPHRASE })
            : null
        }
      >
        <PasswordInput
          id="backup-passphrase"
          value={passphrase}
          disabled={busy}
          aria-invalid={tried && short}
          onChange={(event) => setPassphrase(event.target.value)}
        />
      </FormRow>
      <FormRow
        label={t("serverBackup.passphraseAgain")}
        htmlFor="backup-passphrase-again"
        error={
          tried && !short && mismatch
            ? t("serverBackup.passphraseMismatch")
            : null
        }
      >
        <PasswordInput
          id="backup-passphrase-again"
          value={again}
          disabled={busy}
          aria-invalid={tried && !short && mismatch}
          onChange={(event) => setAgain(event.target.value)}
        />
      </FormRow>
      {state.size.recordings > 0 && (
        <FormRow
          label={t("serverBackup.recordings")}
          hint={t("serverBackup.recordingsHint", {
            size: formatBytes(state.size.recordings),
          })}
        >
          <Switch
            checked={recordings}
            disabled={busy}
            onCheckedChange={setRecordings}
          />
        </FormRow>
      )}
      {state.outsideKeys.length > 0 && (
        <FormRow
          label={t("serverBackup.outsideKeys")}
          hint={t("serverBackup.outsideKeysHint", {
            names: state.outsideKeys.join(", "),
          })}
        >
          <Switch
            checked={outsideKeys}
            disabled={busy}
            onCheckedChange={setOutsideKeys}
          />
        </FormRow>
      )}
      {password !== null && (
        <FormRow
          label={t("serverBackup.password")}
          htmlFor="backup-password"
          error={passwordError}
        >
          <PasswordInput
            id="backup-password"
            autoComplete="current-password"
            autoFocus
            value={password}
            disabled={busy}
            aria-invalid={!!passwordError}
            onChange={(event) => {
              setPassword(event.target.value);
              setPasswordError(null);
            }}
          />
        </FormRow>
      )}
      <FormActions>
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          disabled={running || state.running}
        >
          {t(
            running || state.running
              ? "serverBackup.running"
              : "serverBackup.start",
          )}
        </Button>
        <Facts className="text-small text-fg-dim">
          {t("serverBackup.size", {
            size: formatBytes(
              state.size.data + (recordings ? state.size.recordings : 0),
            ),
          })}
          {t("serverBackup.free", { size: formatBytes(state.freeBytes) })}
        </Facts>
      </FormActions>
    </form>
  );
}

function Backups({
  backups,
  onChanged,
}: {
  backups: Backup[];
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
      <Muted>{t("serverBackup.listHint")}</Muted>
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

/** Settings > Data: one file with the whole server, and the last ones made. */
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

  // Again when a backup starts or ends, for the list and the button.
  React.useEffect(load, [load, running]);

  return (
    <>
      <SettingRow id="data.backup" label={t("settings.data.backup")} wide>
        <Muted>{t("serverBackup.what")}</Muted>
        <p className="text-normal text-warn">{t("serverBackup.warning")}</p>
        {state && (
          <NewBackup state={state} running={running} onStarted={load} />
        )}
        {failed && !state && <Muted>{t("serverBackup.loadFailed")}</Muted>}
      </SettingRow>
      {state && (
        <Block title={t("serverBackup.list")}>
          <Backups backups={state.backups} onChanged={load} />
        </Block>
      )}
    </>
  );
}
