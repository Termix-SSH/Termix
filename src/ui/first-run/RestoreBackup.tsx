import "@/i18n/parts/server-backup";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { Meter } from "@/components/meter";
import { PasswordInput } from "@/components/password-input";
import { isElectron } from "@/lib/electron";
import { useRestore } from "./restore-run";

const KEY_ERRORS = new Set(["keyNeeded", "wrongKey"]);

/** Brings a whole server back from a full backup, while it has no accounts. */
export function RestoreBackup({ onBack }: { onBack?: () => void }) {
  const { t, i18n } = useTranslation();
  const { phase, percent, error, undone, slow, start } = useRestore();
  const [file, setFile] = React.useState<File | null>(null);
  const [passphrase, setPassphrase] = React.useState("");
  const [key, setKey] = React.useState("");
  const [askKey, setAskKey] = React.useState(false);
  const [tried, setTried] = React.useState(false);
  const picker = React.useRef<HTMLInputElement>(null);
  const desktop = isElectron();

  const keyError = error !== null && KEY_ERRORS.has(error);
  React.useEffect(() => {
    if (keyError) setAskKey(true);
  }, [keyError]);

  if (phase === "done") {
    return (
      <div className="flex flex-col gap-3">
        <p role="status" className="text-normal">
          {t(`serverBackup.restore.${desktop ? "doneDesktop" : "done"}`)}
        </p>
        <Button
          variant="primary"
          className="w-full"
          autoFocus
          onClick={() => window.location.reload()}
        >
          {t(`serverBackup.restore.${desktop ? "open" : "signIn"}`)}
        </Button>
      </div>
    );
  }

  if (phase !== "form") {
    return (
      <div role="status" className="flex flex-col gap-3">
        <Meter
          label={t(`serverBackup.restore.${phase}`)}
          percent={phase === "restarting" ? 100 : percent}
          fill="accent"
          value={phase === "restarting" ? "" : undefined}
        />
        {slow && (
          <p className="text-normal text-warn">
            {t("serverBackup.restore.slow")}
          </p>
        )}
      </div>
    );
  }

  const errorText =
    error &&
    t(
      error === "uploadFailed"
        ? "serverBackup.restore.uploadFailed"
        : [
            `serverBackup.restore.error.${error}`,
            "serverBackup.restore.error.failed",
          ],
    );
  const passphraseError =
    error === "wrongPassphrase"
      ? errorText
      : tried && !passphrase
        ? t("serverBackup.restore.passphraseNeeded")
        : null;

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (!file || !passphrase) return;
        void start({ file, passphrase, encryptionKey: key.trim() });
      }}
    >
      <p className="text-normal text-fg-dim">
        {t("serverBackup.restore.text")}
      </p>
      {undone && (
        <ErrorLine>
          {t("serverBackup.restore.undone", {
            when: new Date(undone.createdAt).toLocaleString(i18n?.language, {
              dateStyle: "medium",
              timeStyle: "short",
            }),
            version: undone.version,
          })}
        </ErrorLine>
      )}
      <FormRow
        label={t("serverBackup.restore.file")}
        htmlFor="restore-file"
        error={tried && !file ? t("serverBackup.restore.fileNeeded") : null}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Button id="restore-file" onClick={() => picker.current?.click()}>
            {t("serverBackup.restore.choose")}
          </Button>
          {file && (
            <span className="min-w-0 truncate text-normal">{file.name}</span>
          )}
        </div>
        <input
          ref={picker}
          type="file"
          className="hidden"
          aria-label={t("serverBackup.restore.file")}
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </FormRow>
      <FormRow
        label={t("serverBackup.restore.passphrase")}
        htmlFor="restore-passphrase"
        error={passphraseError}
      >
        <PasswordInput
          id="restore-passphrase"
          autoComplete="off"
          value={passphrase}
          aria-invalid={!!passphraseError}
          onChange={(event) => setPassphrase(event.target.value)}
        />
      </FormRow>
      {askKey && (
        <FormRow
          label={t("serverBackup.restore.key")}
          htmlFor="restore-key"
          hint={t("serverBackup.restore.keyHint")}
          error={keyError ? errorText : null}
        >
          <Input
            id="restore-key"
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            value={key}
            aria-invalid={keyError}
            onChange={(event) => setKey(event.target.value)}
          />
        </FormRow>
      )}
      {errorText && !keyError && error !== "wrongPassphrase" && (
        <ErrorLine>{errorText}</ErrorLine>
      )}
      <Button type="submit" variant="primary" className="w-full">
        {t("serverBackup.restore.start")}
      </Button>
      {onBack && (
        <Button variant="ghost" className="w-full" onClick={onBack}>
          {t("serverBackup.restore.back")}
        </Button>
      )}
    </form>
  );
}
