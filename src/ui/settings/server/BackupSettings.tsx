import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  getBackupPrivateEndpoints,
  setBackupPrivateEndpoints,
} from "@/api/private-endpoints-api";
import {
  BackupError,
  runServerBackup,
  saveBackupSchedule,
  startServerBackup,
  type ServerBackupState,
} from "@/api/server-backup-api";
import { requestStepUp } from "@/auth/StepUpPrompt";
import { Button } from "@/components/button";
import { ErrorLine, FormActions, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { Facts } from "@/components/panel-layout";
import { PasswordInput } from "@/components/password-input";
import { AdvancedBlock } from "@/components/section-card";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import { hourOptions, zoneOptions } from "@/lib/backup-fields";
import { formatBytes } from "@/lib/format";
import {
  changed,
  faults,
  formOf,
  MIN_PASSPHRASE,
  pathStyleOf,
  toSchedule,
  type BackupForm,
  type FormFault,
} from "./backup-form";

/** What the server says when it wants to know it is really you. */
const REFUSED: Record<string, string> = {
  PASSWORD_REQUIRED: "serverBackup.passwordNeeded",
  WRONG_PASSWORD: "serverBackup.wrongPassword",
};

const FAILED: Record<string, string> = {
  SIGN_IN_AGAIN: "serverBackup.signInAgain",
  STEP_UP_REQUIRED: "serverBackup.secondFactorNeeded",
  PASSPHRASE_LENGTH: "serverBackup.passphraseShort",
  passphrase: "serverBackup.passphraseNeeded",
  busy: "serverBackup.busy",
  noSpace: "serverBackup.noSpace",
};

/** Where a refused destination field is shown. */
const DESTINATION: Record<string, keyof BackupForm> = {
  endpoint: "endpoint",
  region: "region",
  bucket: "bucket",
  accessKey: "accessKeyId",
  ca: "ca",
};

function PrivateHosts() {
  const { t } = useTranslation();
  const [hosts, setHosts] = React.useState<string[] | null>(null);
  React.useEffect(() => {
    getBackupPrivateEndpoints()
      .then(setHosts)
      .catch(() => setHosts([]));
  }, []);
  const save = async (text: string) => {
    const next = text
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (!hosts || next.join(",") === hosts.join(",")) return;
    try {
      setHosts(await setBackupPrivateEndpoints(next));
    } catch {
      toast.error(t("serverBackup.privateHostsFailed"));
    }
  };
  return (
    <FormRow
      label={t("serverBackup.privateHosts")}
      htmlFor="backup-private-hosts"
      hint={t("serverBackup.privateHostsHint")}
    >
      <Input
        id="backup-private-hosts"
        key={hosts?.join(",")}
        defaultValue={hosts?.join(", ")}
        disabled={!hosts}
        placeholder="minio.lan, 192.168.1.20"
        onBlur={(event) => void save(event.target.value)}
      />
    </FormRow>
  );
}

/** When, where and how many, with Save and Back up now. */
export function BackupSettings({
  state,
  running,
  onChanged,
}: {
  state: ServerBackupState;
  running: boolean;
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [saved, setSaved] = React.useState(state.schedule);
  const [form, setForm] = React.useState(() => formOf(state.schedule));
  const [password, setPassword] = React.useState<string | null>(null);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [shown, setShown] = React.useState<FormFault[]>([]);
  const [refused, setRefused] = React.useState<BackupError | null>(null);
  const [advanced, setAdvanced] = React.useState(false);
  const [busy, setBusy] = React.useState<"save" | "run" | null>(null);

  const set = <K extends keyof BackupForm>(key: K, value: BackupForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setShown([]);
    setRefused(null);
  };

  const hours = React.useMemo(
    () => hourOptions(i18n?.language),
    [i18n?.language],
  );
  const zones = React.useMemo(() => zoneOptions(form.zone), [form.zone]);

  const report = (error: unknown) => {
    const code = (error instanceof BackupError && error.code) || "";
    if (code === "BUCKET" || code === "DESTINATION") {
      const refusal = error as BackupError;
      setRefused(refusal);
      if (refusal.problem === "privateAddress" || refusal.problem === "ca") {
        setAdvanced(true);
      }
      return;
    }
    if (REFUSED[code]) {
      setPassword((current) => current ?? "");
      setPasswordError(t(REFUSED[code]));
      return;
    }
    const tooMany = error instanceof BackupError && error.status === 429;
    toast.error(
      t(
        tooMany
          ? "serverBackup.tooMany"
          : (FAILED[code] ?? "serverBackup.failed"),
        { min: MIN_PASSPHRASE },
      ),
    );
  };

  /** Sends, and asks for the second factor once when the server wants it. */
  const guarded = async (send: () => Promise<void>): Promise<boolean> => {
    try {
      await send();
      return true;
    } catch (error) {
      const stepUp =
        error instanceof BackupError && error.code === "STEP_UP_REQUIRED";
      if (stepUp && (await requestStepUp())) {
        try {
          await send();
          return true;
        } catch (again) {
          report(again);
          return false;
        }
      }
      report(error);
      return false;
    }
  };

  const proof = () => (password ? { currentPassword: password } : {});

  const save = () =>
    guarded(async () => {
      const result = await saveBackupSchedule({
        ...toSchedule(form, saved),
        ...proof(),
      });
      setSaved(result.schedule);
      setForm(formOf(result.schedule));
      onChanged();
    });

  const act = async (action: "save" | "run") => {
    setPasswordError(null);
    setRefused(null);
    // A passphrase typed for one backup, with nothing to save it for.
    const once =
      action === "run" &&
      !saved.hasPassphrase &&
      form.schedule === "off" &&
      !form.s3On;
    const found = faults(form, saved, !once || !form.passphrase);
    setShown(found);
    if (found.length) return;
    setBusy(action);
    try {
      if (once) {
        const sent = await guarded(async () => {
          await startServerBackup({
            passphrase: form.passphrase,
            recordings: form.recordings,
            outsideKeys: form.outsideKeys,
            ...proof(),
          });
        });
        if (!sent) return;
        setForm((current) => ({ ...current, passphrase: "", again: "" }));
      } else {
        if ((action === "save" || changed(form, saved)) && !(await save())) {
          return;
        }
        if (action === "save") toast.success(t("serverBackup.saved"));
        else if (
          !(await guarded(async () => {
            await runServerBackup(password || undefined);
          }))
        ) {
          return;
        }
      }
      setPassword(null);
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const fault = (name: FormFault, key: string) =>
    shown.includes(name) ? t(key, { min: MIN_PASSPHRASE }) : null;
  const refusedAt = (field: keyof BackupForm) =>
    refused?.code === "DESTINATION" &&
    DESTINATION[refused.problem ?? ""] === field
      ? t(`serverBackup.destinationProblem.${refused.problem}`)
      : null;

  const text = (
    field: "endpoint" | "region" | "bucket" | "prefix" | "accessKeyId",
    label: string,
    options: {
      hint?: string;
      placeholder?: string;
      error?: string | null;
    } = {},
  ) => {
    const error = options.error ?? refusedAt(field);
    return (
      <FormRow
        label={label}
        htmlFor={`backup-${field}`}
        hint={options.hint}
        error={error}
      >
        <Input
          id={`backup-${field}`}
          value={form[field]}
          placeholder={options.placeholder}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!error}
          onChange={(event) => set(field, event.target.value)}
        />
      </FormRow>
    );
  };

  const passphraseError =
    fault("passphraseShort", "serverBackup.passphraseShort") ??
    fault("passphraseNeeded", "serverBackup.passphraseNeeded");
  const isRunning = running || state.running;

  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void act("save");
      }}
    >
      <FormRow label={t("serverBackup.schedule")}>
        <Select
          value={form.schedule}
          onValueChange={(value) =>
            set("schedule", value as BackupForm["schedule"])
          }
          options={(["off", "daily", "weekly"] as const).map((value) => ({
            value,
            label: t(`serverBackup.schedules.${value}`),
          }))}
        />
      </FormRow>
      {form.schedule !== "off" && (
        <>
          <FormRow label={t("serverBackup.hour")}>
            <Select
              value={String(form.hour)}
              onValueChange={(value) => set("hour", Number(value))}
              options={hours}
            />
          </FormRow>
          <FormRow label={t("serverBackup.zone")}>
            <Select
              value={form.zone}
              onValueChange={(value) => set("zone", value)}
              options={zones}
            />
          </FormRow>
        </>
      )}
      <FormRow
        label={t("serverBackup.keep")}
        htmlFor="backup-keep"
        hint={t("serverBackup.keepHint")}
        error={fault("keep", "serverBackup.keepRange")}
      >
        <Input
          id="backup-keep"
          type="number"
          min={1}
          max={365}
          value={form.keep}
          onChange={(event) => set("keep", event.target.value)}
        />
      </FormRow>
      <FormRow
        label={t("serverBackup.passphrase")}
        htmlFor="backup-passphrase"
        hint={t(
          saved.hasPassphrase
            ? "serverBackup.passphraseSaved"
            : "serverBackup.passphraseHint",
          { min: MIN_PASSPHRASE },
        )}
        error={passphraseError}
      >
        <PasswordInput
          id="backup-passphrase"
          autoComplete="new-password"
          value={form.passphrase}
          placeholder={saved.hasPassphrase ? "••••••••" : undefined}
          aria-invalid={!!passphraseError}
          onChange={(event) => set("passphrase", event.target.value)}
        />
      </FormRow>
      {form.passphrase && (
        <FormRow
          label={t("serverBackup.passphraseAgain")}
          htmlFor="backup-passphrase-again"
          error={fault("passphraseMismatch", "serverBackup.passphraseMismatch")}
        >
          <PasswordInput
            id="backup-passphrase-again"
            autoComplete="new-password"
            value={form.again}
            aria-invalid={shown.includes("passphraseMismatch")}
            onChange={(event) => set("again", event.target.value)}
          />
        </FormRow>
      )}
      {state.size.recordings > 0 && (
        <FormRow
          label={t("serverBackup.recordings")}
          hint={t("serverBackup.recordingsHint", {
            size: formatBytes(state.size.recordings),
          })}
        >
          <Switch
            checked={form.recordings}
            onCheckedChange={(value) => set("recordings", value)}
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
            checked={form.outsideKeys}
            onCheckedChange={(value) => set("outsideKeys", value)}
          />
        </FormRow>
      )}
      <FormRow label={t("serverBackup.s3")} hint={t("serverBackup.s3Hint")}>
        <Switch
          checked={form.s3On}
          onCheckedChange={(value) => set("s3On", value)}
        />
      </FormRow>
      {form.s3On && (
        <>
          {text("endpoint", t("serverBackup.endpoint"), {
            hint: t("serverBackup.endpointHint"),
            placeholder: "https://minio.example.com:9000",
          })}
          {text("region", t("serverBackup.region"), {
            placeholder: "us-east-1",
          })}
          {text("bucket", t("serverBackup.bucket"), {
            error: fault("bucket", "serverBackup.destinationProblem.bucket"),
          })}
          {text("prefix", t("serverBackup.folder"), {
            hint: t("serverBackup.folderHint"),
            placeholder: "termix/",
          })}
          {text("accessKeyId", t("serverBackup.accessKey"), {
            error: fault(
              "accessKey",
              "serverBackup.destinationProblem.accessKey",
            ),
          })}
          <FormRow
            label={t("serverBackup.secretKey")}
            htmlFor="backup-secret"
            hint={saved.s3 ? t("serverBackup.secretSaved") : undefined}
            error={fault("secret", "serverBackup.secretNeeded")}
          >
            <PasswordInput
              id="backup-secret"
              autoComplete="new-password"
              value={form.secret}
              placeholder={saved.s3 ? "••••••••" : undefined}
              aria-invalid={shown.includes("secret")}
              onChange={(event) => set("secret", event.target.value)}
            />
          </FormRow>
          <AdvancedBlock open={advanced} onOpenChange={setAdvanced}>
            <div className="flex flex-col gap-3 p-3">
              <FormRow
                label={t("serverBackup.pathStyle")}
                hint={t("serverBackup.pathStyleHint")}
              >
                <Switch
                  checked={pathStyleOf(form)}
                  onCheckedChange={(value) => set("pathStyle", value)}
                />
              </FormRow>
              <FormRow
                label={t("serverBackup.ca")}
                htmlFor="backup-ca"
                hint={t("serverBackup.caHint")}
                error={refusedAt("ca")}
              >
                <Textarea
                  id="backup-ca"
                  rows={4}
                  className="font-mono"
                  value={form.ca}
                  placeholder="-----BEGIN CERTIFICATE-----"
                  onChange={(event) => set("ca", event.target.value)}
                />
              </FormRow>
              <PrivateHosts />
            </div>
          </AdvancedBlock>
        </>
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
            aria-invalid={!!passwordError}
            onChange={(event) => {
              setPassword(event.target.value);
              setPasswordError(null);
            }}
          />
        </FormRow>
      )}
      {refused?.code === "BUCKET" && (
        <ErrorLine>
          {t(`serverBackup.bucketProblem.${refused.problem}`)}
        </ErrorLine>
      )}
      <FormActions>
        <Button
          type="submit"
          variant="primary"
          busy={busy === "save"}
          disabled={busy !== null}
        >
          {t("common.save")}
        </Button>
        <Button
          type="button"
          busy={busy === "run"}
          disabled={busy !== null || isRunning}
          onClick={() => void act("run")}
        >
          {t(isRunning ? "serverBackup.running" : "serverBackup.start")}
        </Button>
      </FormActions>
      <Facts className="text-small text-fg-dim">
        {state.nextRunAt &&
          t("serverBackup.nextRun", {
            when: new Date(state.nextRunAt).toLocaleString(i18n?.language, {
              dateStyle: "medium",
              timeStyle: "short",
            }),
          })}
        {t("serverBackup.size", {
          size: formatBytes(
            state.size.data + (form.recordings ? state.size.recordings : 0),
          ),
        })}
        {t("serverBackup.free", { size: formatBytes(state.freeBytes) })}
      </Facts>
    </form>
  );
}
