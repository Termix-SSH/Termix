import { formatDateTime } from "@/lib/format";
import { runVisibleInterval } from "@/lib/visible-interval";
import * as React from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { FormActions, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { Facts } from "@/components/panel-layout";
import { PasswordInput } from "@/components/password-input";
import { Switch } from "@/components/switch";
import {
  getForwardingStatus,
  testForwarding,
  type DeliveryFailure,
  type ForwardingStatus,
} from "@/api/audit-tools-api";
import {
  getPluginAdminSettings,
  PluginSettingsValidationError,
  updatePluginAdminSettings,
} from "@/api/plugins-api";
import { Advanced, LoadFailed, SettingRow } from "../parts";

const ID = "audit-tools";
const REFRESH_MS = 10_000;

interface Form {
  url: string;
  token: string;
  alertOnFailure: boolean;
  allowPrivate: boolean;
}

const say = (t: TFunction, key: string, values?: Record<string, unknown>) =>
  t(`features.audit-tools.forwarding.${key}`, values);

const reason = (t: TFunction, { code, status }: DeliveryFailure) =>
  say(t, `error.${code}`, { status });

function StatusLine({ status }: { status: ForwardingStatus }) {
  const { t } = useTranslation();
  if (status.state === "off") return <span>{say(t, "off")}</span>;
  const time = (value: string) => formatDateTime(value, { seconds: true });
  return (
    <>
      <Badge variant={status.failure ? "error" : "ok"}>
        {say(t, status.failure ? "failing" : "on")}
      </Badge>
      <Facts className="flex-wrap">
        {status.failure && reason(t, status.failure)}
        {status.failure &&
          say(t, "since", { time: time(status.failure.since) })}
        {status.sentAt
          ? say(t, "lastSent", { time: time(status.sentAt) })
          : !status.failure && say(t, "nothingYet")}
        {status.source === "env" && say(t, "fromEnv")}
      </Facts>
    </>
  );
}

/** Copies every audit entry to an HTTP collector, like a SIEM. */
export function AuditForwarding() {
  const { t } = useTranslation();
  const [form, setForm] = React.useState<Form | null>(null);
  const [saved, setSaved] = React.useState<Form | null>(null);
  const [hasToken, setHasToken] = React.useState(false);
  const [status, setStatus] = React.useState<ForwardingStatus | null>(null);
  const [errors, setErrors] = React.useState<{ url?: string; token?: string }>(
    {},
  );
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [tested, setTested] = React.useState<DeliveryFailure | "ok" | null>(
    null,
  );

  const show = React.useCallback((values: Record<string, unknown>) => {
    const next: Form = {
      url: typeof values.url === "string" ? values.url : "",
      token: "",
      alertOnFailure: values.alertOnFailure !== false,
      allowPrivate: values.allowPrivate === true,
    };
    setHasToken(!!(values.token as { set?: boolean } | undefined)?.set);
    setSaved(next);
    setForm(next);
  }, []);

  const refresh = React.useCallback(
    () =>
      getForwardingStatus()
        .then(setStatus)
        .catch(() => {}),
    [],
  );

  const load = React.useCallback(() => {
    setFailed(false);
    getPluginAdminSettings(ID)
      .then(show)
      .catch(() => setFailed(true));
  }, [show]);

  React.useEffect(() => {
    load();
    void refresh();
    return runVisibleInterval(() => void refresh(), REFRESH_MS);
  }, [load, refresh]);

  if (!form || !saved)
    return failed ? (
      <SettingRow
        id="security.auditForwarding"
        label={say(t, "title")}
        hint={say(t, "hint")}
        wide
      >
        <LoadFailed onRetry={load} />
      </SettingRow>
    ) : null;

  const change = (values: Partial<Form>) => {
    setForm({ ...form, ...values });
    setErrors({});
    setTested(null);
  };
  const dirty = (Object.keys(form) as (keyof Form)[]).some(
    (key) => form[key] !== saved[key],
  );
  const url = form.url.trim();
  const token = form.token.trim();

  const showErrors = (fields: Record<string, unknown>) =>
    setErrors({
      ...(fields.url ? { url: say(t, "badUrl") } : {}),
      ...(fields.token
        ? { token: say(t, token ? "badToken" : "tokenAgain") }
        : {}),
    });

  const save = async () => {
    setBusy(true);
    try {
      show(
        await updatePluginAdminSettings(ID, {
          url,
          alertOnFailure: form.alertOnFailure,
          allowPrivate: form.allowPrivate,
          // Turning it off also forgets the token.
          ...(token || !url ? { token: url ? token : "" } : {}),
        }),
      );
      setErrors({});
      // The server picks a change up after a second.
      window.setTimeout(() => void refresh(), 1500);
    } catch (error) {
      if (error instanceof PluginSettingsValidationError) {
        showErrors(error.errors);
      } else {
        toast.error(t("settings.saveFailed"));
      }
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  const test = async () => {
    setBusy(true);
    setTested(null);
    try {
      const answer = await testForwarding({
        url,
        allowPrivate: form.allowPrivate,
        ...(token ? { token } : {}),
      });
      if ("fields" in answer) showErrors(answer.fields);
      else setTested("error" in answer ? answer.error : "ok");
    } catch {
      toast.error(say(t, "testFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingRow
      id="security.auditForwarding"
      label={say(t, "title")}
      hint={say(t, "hint")}
      wide
    >
      <FormRow
        label={say(t, "url")}
        htmlFor="audit-forward-url"
        error={errors.url}
      >
        <Input
          id="audit-forward-url"
          type="url"
          value={form.url}
          placeholder="https://siem.example.com/ingest"
          onChange={(event) => change({ url: event.target.value })}
        />
      </FormRow>
      <FormRow
        label={say(t, "token")}
        htmlFor="audit-forward-token"
        hint={say(t, "tokenHint")}
        error={errors.token}
      >
        <PasswordInput
          id="audit-forward-token"
          value={form.token}
          placeholder={hasToken ? t("fields.secretSaved") : undefined}
          onChange={(event) => change({ token: event.target.value })}
        />
      </FormRow>
      <Advanced>
        <FormRow label={say(t, "alert")} hint={say(t, "alertHint")}>
          <Switch
            aria-label={say(t, "alert")}
            checked={form.alertOnFailure}
            onCheckedChange={(alertOnFailure) => change({ alertOnFailure })}
          />
        </FormRow>
        <FormRow label={say(t, "private")} hint={say(t, "privateHint")}>
          <Switch
            aria-label={say(t, "private")}
            checked={form.allowPrivate}
            onCheckedChange={(allowPrivate) => change({ allowPrivate })}
          />
        </FormRow>
      </Advanced>
      <FormActions>
        <Button
          variant="primary"
          disabled={busy || !dirty}
          onClick={() => void save()}
        >
          {t("common.save")}
        </Button>
        <Button disabled={busy || !url} onClick={() => void test()}>
          {say(t, "test")}
        </Button>
        {tested && (
          <span
            role="status"
            className={
              tested === "ok" ? "text-small text-ok" : "text-small text-error"
            }
          >
            {tested === "ok" ? say(t, "testOk") : reason(t, tested)}
          </span>
        )}
      </FormActions>
      {status && (
        <div className="flex flex-wrap items-center gap-2 text-small text-fg-dim">
          <StatusLine status={status} />
        </div>
      )}
    </SettingRow>
  );
}
