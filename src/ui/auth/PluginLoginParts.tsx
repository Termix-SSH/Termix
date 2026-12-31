/**
 * Login methods and second factors the shell draws from what a plugin's
 * backend describes: buttons, fields and WebAuthn prompts. No plugin code
 * runs on the login screen.
 */

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  KeyIcon,
  PasskeyFillIcon,
} from "@/components/icons";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { pluginKey } from "@/lib/plugin-i18n";
import {
  getWebAuthnLoginOptions,
  type LoginField,
  type PublicLoginMethod,
  type SecondFactorRef,
} from "@/api/auth-methods-api";
import { readWebAuthnStart, runWebAuthn } from "./webauthn-browser";
import { LoginPageError } from "./login-errors";
import { keyErrorText, keyProblem, keyProblemText } from "./key-problems";

/** Shows a failed step on the login page. */
export type ShowError = (error: unknown, fallbackKey: string) => void;

/** Says what the browser had against the key, not only that it failed. */
function showKeyError(
  error: unknown,
  t: (key: string) => string,
  onError: ShowError,
): void {
  if ((error as { name?: unknown })?.name === "AbortError") return;
  const text = keyErrorText(error, t);
  onError(
    text ? new LoginPageError(text) : error,
    "auth.pluginLogin.keyFailed",
  );
}

/** A plugin's own string, falling back to core's. */
function usePluginText(pluginId: string) {
  const { t } = useTranslation([pluginId, "translation"]);
  return (key: string, options?: Record<string, unknown>) =>
    t(pluginKey(pluginId, key), {
      ...options,
      defaultValue: t(key, { defaultValue: key, ...options }),
    });
}

function FieldInputs({
  pluginId,
  fields,
  values,
  onChange,
  disabled,
}: {
  pluginId: string;
  fields: LoginField[];
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
  disabled: boolean;
}) {
  const text = usePluginText(pluginId);
  return (
    <>
      {fields.map((field, index) => (
        <FormRow key={field.name} label={text(field.labelKey)}>
          <Input
            type={field.type === "password" ? "password" : "text"}
            autoComplete={
              field.autocomplete ??
              (field.type === "code" ? "one-time-code" : undefined)
            }
            value={values[field.name] ?? ""}
            onChange={(e) => onChange(field.name, e.target.value)}
            disabled={disabled}
            autoFocus={index === 0}
          />
        </FormRow>
      ))}
    </>
  );
}

function FieldForm({
  pluginId,
  fields,
  disabled,
  hint,
  submitLabel,
  onSubmit,
}: {
  pluginId: string;
  fields: LoginField[];
  disabled: boolean;
  hint?: string;
  submitLabel: string;
  onSubmit: (values: Record<string, string>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const empty = fields.some((field) => !(values[field.name] ?? "").trim());
    setMissing(empty);
    if (empty) return;
    setBusy(true);
    try {
      await onSubmit(values);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <FieldInputs
        pluginId={pluginId}
        fields={fields}
        values={values}
        onChange={(name, value) =>
          setValues((current) => ({ ...current, [name]: value }))
        }
        disabled={disabled || busy}
      />
      {hint && <p className="text-small text-fg-dim">{hint}</p>}
      {missing && <ErrorLine>{t("errors.requiredField")}</ErrorLine>}
      <Button
        type="submit"
        variant="primary"
        busy={busy}
        disabled={disabled}
        className="w-full"
      >
        {submitLabel}
      </Button>
    </form>
  );
}

function FormMethod({
  method,
  instances,
  disabled,
  submit,
}: {
  method: PublicLoginMethod;
  instances: PublicLoginMethod["instances"];
  disabled: boolean;
  submit: (body: Record<string, unknown>, instanceId?: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const text = usePluginText(method.pluginId);
  const [open, setOpen] = useState<string | null>(null);
  const fields = method.fields ?? [];
  if (fields.length === 0) return null;
  if (instances.length === 0) {
    return (
      <FieldForm
        pluginId={method.pluginId}
        fields={fields}
        disabled={disabled}
        submitLabel={text(method.labelKey)}
        onSubmit={(values) => submit(values)}
      />
    );
  }
  return (
    <>
      {instances.map((instance) => {
        const expanded = open === instance.id;
        return (
          <div key={instance.id} className="flex flex-col gap-2">
            <Button
              type="button"
              aria-expanded={expanded}
              onClick={() => setOpen(expanded ? null : instance.id)}
              className="w-full"
            >
              {t("auth.loginWithProvider", { name: instance.label })}
              {expanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
            </Button>
            {expanded && (
              <div>
                <FieldForm
                  pluginId={method.pluginId}
                  fields={fields}
                  disabled={disabled}
                  submitLabel={t("auth.pluginLogin.signIn")}
                  onSubmit={(values) => submit(values, instance.id)}
                />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

function WebAuthnMethod({
  method,
  instanceId,
  disabled,
  username,
  submit,
  onError,
}: {
  method: PublicLoginMethod;
  instanceId?: string;
  disabled: boolean;
  username?: string;
  submit: (body: Record<string, unknown>, instanceId?: string) => Promise<void>;
  onError: ShowError;
}) {
  const text = usePluginText(method.pluginId);
  const [busy, setBusy] = useState(false);
  const { t } = useTranslation();
  if (keyProblem()) return null;
  async function run() {
    setBusy(true);
    try {
      const start = await getWebAuthnLoginOptions(
        method.id,
        instanceId,
        username?.trim() || undefined,
      );
      const response = await runWebAuthn("get", start.publicKey);
      await submit({ ...(start.context ?? {}), response }, instanceId);
    } catch (error) {
      showKeyError(error, t, onError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button
      type="button"
      onClick={() => void run()}
      busy={busy}
      disabled={disabled}
      className="w-full"
    >
      <PasskeyFillIcon />
      {text(method.labelKey)}
    </Button>
  );
}

/** One login method the server described, drawn by the shell. */
export function PluginLoginMethodView({
  method,
  view,
  disabled,
  username,
  submit,
  startRedirect,
  onError,
}: {
  method: PublicLoginMethod;
  view: "password" | "external";
  disabled: boolean;
  username?: string;
  submit: (body: Record<string, unknown>, instanceId?: string) => Promise<void>;
  startRedirect: (instanceId?: string) => void;
  onError: ShowError;
}) {
  const { t } = useTranslation();
  const instances = method.instances.filter(
    (instance) => !instance.views || instance.views.includes(view),
  );
  // A method that lists instances shows nothing once none fit this page.
  if (method.instances.length > 0 && instances.length === 0) return null;

  if (method.kind === "redirect") {
    return (
      <>
        {instances.map((instance) => (
          <Button
            key={`${method.id}:${instance.id}`}
            onClick={() => startRedirect(instance.id)}
            disabled={disabled}
            className="w-full"
          >
            {t("auth.loginWithProvider", { name: instance.label })}
          </Button>
        ))}
      </>
    );
  }
  if (method.kind === "webauthn") {
    return (
      <WebAuthnMethod
        method={method}
        instanceId={instances[0]?.id}
        disabled={disabled}
        username={username}
        submit={submit}
        onError={onError}
      />
    );
  }
  return (
    <FormMethod
      method={method}
      instances={instances}
      disabled={disabled}
      submit={submit}
    />
  );
}

/** The second factor step, drawn from the factor's prompt. */
export function PluginSecondFactorView({
  factor,
  disabled,
  verify,
  challenge,
  cancel,
  onError,
}: {
  factor: SecondFactorRef;
  disabled: boolean;
  verify: (body: Record<string, unknown>) => Promise<void>;
  challenge: () => Promise<unknown>;
  /** Left out where the surface around it has its own Cancel. */
  cancel?: () => void;
  onError: ShowError;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const prompt = factor.prompt;
  if (!prompt) return null;

  const cancelButton = cancel && (
    <Button
      type="button"
      variant="ghost"
      onClick={cancel}
      disabled={busy}
      className="w-full"
    >
      {t("common.back")}
    </Button>
  );

  if (prompt.kind === "webauthn") {
    const problem = keyProblem();
    if (problem) {
      return (
        <div className="flex flex-col gap-3">
          <p className="text-normal text-fg-dim">
            {keyProblemText(problem, t)}
          </p>
          {cancelButton}
        </div>
      );
    }
    const run = async () => {
      setBusy(true);
      try {
        const start = readWebAuthnStart(await challenge());
        if (!start) throw new Error(t("auth.pluginLogin.keyFailed"));
        const response = await runWebAuthn("get", start.publicKey);
        await verify({ ...start.context, response });
      } catch (error) {
        showKeyError(error, t, onError);
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="flex flex-col gap-3">
        <p className="text-normal text-fg-dim">
          {t("auth.pluginLogin.keyPrompt")}
        </p>
        <Button
          type="button"
          variant="primary"
          onClick={() => void run()}
          busy={busy}
          disabled={disabled}
          className="w-full"
        >
          <KeyIcon />
          {t("auth.pluginLogin.useKey")}
        </Button>
        {cancelButton}
      </div>
    );
  }

  const fields: LoginField[] =
    prompt.kind === "fields"
      ? prompt.fields
      : [
          {
            name: prompt.field ?? "code",
            type: "code",
            labelKey: prompt.labelKey ?? "auth.pluginLogin.code",
          },
        ];
  // The authenticator app step also takes a recovery code.
  const hint = factor.id === "totp" ? t("auth.recoveryCodeHint") : undefined;
  return (
    <div className="flex flex-col gap-3">
      <FieldForm
        pluginId={factor.pluginId}
        fields={fields}
        disabled={disabled}
        hint={hint}
        submitLabel={t("auth.pluginLogin.verify")}
        onSubmit={(values) => verify(values)}
      />
      {cancelButton}
    </div>
  );
}
