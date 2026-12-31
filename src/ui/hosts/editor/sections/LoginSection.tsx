import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { getUserInfo } from "@/api/auth-api";
import { FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { SshAuthProviderFields } from "@/hosts/SshAuthProviderFields";
import { isSecretManagerReference } from "@/types/secret-reference";
import {
  PluginComponent,
  usePluginComponent,
} from "@/plugin-host/component-registry";
import { useSshAuthEditors } from "@/registry/auth-registry";
import type { Host } from "@/types/ui-types";
import type { PluginSettingsField } from "../../../../backend/plugins/sdk/manifest";
import { Field } from "../fields";
import type { HostAuthType } from "../host-form-data";
import type { CredentialOption } from "../quick-created-credential";
import type { HostFormState } from "../use-host-form";
import { AgentFields } from "./login/AgentFields";
import { CredentialFields } from "./login/CredentialFields";
import { KeyFields } from "./login/KeyFields";
import { MoreSignIn } from "./login/MoreSignIn";
import { QuickCredential } from "./login/QuickCredential";
import { SecretInput } from "./login/SecretInput";
import { SignInMethod } from "./login/SignInMethod";

type Providers = ReturnType<typeof useSshAuthProviders>;
type Provider = ReturnType<Providers["find"]>;

/** What a reference box shows: a saved secret is not a reference. */
const secretValue = (value: string, saved: string) =>
  value === saved ? "" : value;

export interface LoginSectionProps {
  state: HostFormState;
  host: Host | null;
  credentials: CredentialOption[];
  adminTargetUserId?: string;
  onEditCredential?: (credentialId: string) => void;
  /** First run: only what is needed to reach the host. */
  compact?: boolean;
}

/** The credentials to pick from, with one just saved from this host. */
function useListWithCreated(credentials: CredentialOption[]) {
  const [created, add] = useState<CredentialOption | null>(null);
  const missing = created && !credentials.some((c) => c.id === created.id);
  return { all: missing ? [...credentials, created] : credentials, add };
}

/** The methods this host may be given. */
function selectableMethods(state: HostFormState, providers: Providers) {
  const types = providers.providers
    .filter((option) => option.available)
    .map((option) => option.type);
  if (!state.defaultsMode) return types;
  // A default never carries a login of its own, and a credential belongs to
  // one user, so the server level cannot hold one.
  const admin = state.defaults.level === "admin";
  return types.filter(
    (type) =>
      type !== "password" &&
      type !== "key" &&
      (type !== "credential" || !admin),
  );
}

/** A saved login can become a credential once it has something in it. */
function canSaveAsCredential(
  state: HostFormState,
  host: Host | null,
  method: string,
) {
  if (state.isShared || state.defaultsMode) return false;
  const { password, key } = state.form;
  if (method === "password") return !!password || !!host?.hasPassword;
  if (method !== "key") return false;
  return (!!key && key !== "existing_key") || !!host?.hasKey;
}

/**
 * A choice of the form, not an auth type: the host still saves password or
 * key, holding a reference. Read once, so typing a reference by hand into a
 * password box never swaps the fields under the cursor.
 */
function useSecretPicked(form: HostFormState["form"]) {
  return useState(
    () =>
      (form.authType === "password" &&
        isSecretManagerReference(form.password)) ||
      (form.authType === "key" && isSecretManagerReference(form.key)),
  );
}

function useExternalUser() {
  const [external, setExternal] = useState(false);
  useEffect(() => {
    getUserInfo()
      .then((info) => setExternal(!!info.is_external))
      .catch(() => {});
  }, []);
  return external;
}

function UsernameField({
  state,
  current,
  hintKey,
  locked,
}: {
  state: HostFormState;
  current: Provider;
  hintKey: string | undefined;
  locked: boolean;
}) {
  const { t } = useTranslation();
  const external = useExternalUser();
  const id = useId();
  const pluginHint =
    current?.pluginId !== "core" ? current?.descriptionKey : undefined;
  const key = external ? "hosts.externalUsernameHint" : hintKey || pluginHint;
  return (
    <Field
      label={t("hosts.username")}
      settingKey="core.username"
      htmlFor={id}
      hint={key ? t(key) : undefined}
    >
      <Input
        id={id}
        placeholder="root"
        autoComplete="off"
        value={state.form.username}
        disabled={locked}
        onChange={(event) => state.setField("username", event.target.value)}
      />
    </Field>
  );
}

function PasswordRow({ state }: { state: HostFormState }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <FormRow label={t("hosts.password")} htmlFor={id}>
      <SecretInput
        id={id}
        value={state.form.password}
        saved="existing_password"
        savedLabel={t("hosts.passwordSaved")}
        onChange={(value) => state.setField("password", value)}
      />
    </FormRow>
  );
}

function SecretManagerFields({
  state,
  method,
}: {
  state: HostFormState;
  method: string;
}) {
  const { form, setField } = state;
  return (
    <PluginComponent
      id="credentials.secretManager"
      use={method}
      onUse={(use: string) => setField("authType", use as HostAuthType)}
      password={secretValue(form.password, "existing_password")}
      passwordSaved={form.password === "existing_password"}
      onPassword={(value: string) => setField("password", value)}
      privateKey={secretValue(form.key, "existing_key")}
      privateKeySaved={form.key === "existing_key"}
      onPrivateKey={(value: string) => setField("key", value)}
      passphrase={secretValue(form.keyPassword, "existing_key_password")}
      passphraseSaved={form.keyPassword === "existing_key_password"}
      onPassphrase={(value: string) => setField("keyPassword", value)}
      onUsername={(value: string) => setField("username", value)}
    />
  );
}

/** The boxes a plugin's own method asks for. */
function ProviderFields({
  state,
  host,
  current,
}: {
  state: HostFormState;
  host: Host | null;
  current: Provider;
}) {
  const editors = useSshAuthEditors();
  const method = current?.type ?? state.form.authType;
  const Editor = editors.find((editor) => editor.id === method)?.component;
  if (Editor) {
    return (
      <Editor
        form={state.form}
        setField={
          state.setField as unknown as (key: string, value: unknown) => void
        }
      />
    );
  }
  if (!current?.available || current.pluginId === "core") return null;
  if (current.fields.length === 0) return null;
  return (
    <SshAuthProviderFields
      pluginId={current.pluginId}
      hostId={host?.id ? Number(host.id) : undefined}
      fields={current.fields as unknown as PluginSettingsField[]}
    />
  );
}

function methodLabel(
  option: Provider,
  type: string,
  t: ReturnType<typeof useTranslation>["t"],
) {
  if (option?.editorTitleKey) return t(option.editorTitleKey);
  if (option?.labelKey) return t(option.labelKey, { defaultValue: type });
  return type;
}

/** Says why a saved method cannot be used here. */
function useMissingNotice(providers: Providers, method: string) {
  const { t } = useTranslation();
  const current = providers.find(method);
  if (!providers.loaded || !method || current?.available) return null;
  return current?.missingPlugin
    ? t("hosts.authTypeNeedsPlugin", {
        type: method,
        plugin: current.missingPlugin.name,
      })
    : t("hosts.authTypeUnknown", { type: method });
}

/** How Termix logs in to the host, and the login extras. */
export function LoginSection({
  state,
  host,
  credentials,
  adminTargetUserId,
  onEditCredential,
  compact = false,
}: LoginSectionProps) {
  const { t } = useTranslation();
  const { form, setField, setForm, setDirty, lockLogin } = state;
  const editors = useSshAuthEditors();
  const providers = useSshAuthProviders();
  const secretManagerReady = !!usePluginComponent("credentials.secretManager");
  const [secretPicked, setSecretPicked] = useSecretPicked(form);

  const current = providers.find(form.authType);
  // A host saved with an old alias shows as the type that replaced it.
  const method: string = current?.type ?? form.authType;
  const missingNotice = useMissingNotice(providers, method);
  const selectable = selectableMethods(state, providers);
  // A host default never carries a login.
  const secretOffered = secretManagerReady && selectable.includes("password");
  const holdsSecret = method === "password" || method === "key";
  const secret = secretOffered && secretPicked && holdsSecret;

  const list = useListWithCreated(credentials);
  const allCredentials = list.all;
  const selectedCredential = allCredentials.find(
    (c) => String(c.id) === String(form.credentialId),
  );

  const pickCreated = (credential: CredentialOption) => {
    list.add(credential);
    // The host now points at the new credential, which still needs a save.
    setDirty(true);
    setForm((before) => ({
      ...before,
      authType: "credential",
      credentialId: credential.id,
    }));
  };

  // Shared hosts never show the owner's login.
  if (state.isShared) {
    return (
      <p className="text-normal text-fg-dim">
        {t(
          host?.shareSshAuth
            ? "hosts.sharing.ownerAuthShared"
            : "hosts.sharing.ownerAuthPrivate",
        )}
      </p>
    );
  }

  return (
    <>
      <SignInMethod
        method={method}
        selectable={selectable}
        label={(type) => methodLabel(providers.find(type), type, t)}
        secretOffered={secretOffered}
        secret={secret}
        locked={lockLogin}
        error={missingNotice}
        onPick={(type) => {
          setSecretPicked(false);
          setField("authType", type as HostAuthType);
        }}
        onPickSecret={() => {
          setSecretPicked(true);
          if (!holdsSecret) setField("authType", "password");
        }}
      />

      <UsernameField
        state={state}
        current={current}
        hintKey={editors.find((editor) => editor.id === method)?.hintKey}
        locked={
          method === "credential" &&
          !!selectedCredential?.username &&
          !form.overrideCredentialUsername
        }
      />

      {secret && <SecretManagerFields state={state} method={method} />}
      {method === "password" && !secret && <PasswordRow state={state} />}
      {method === "key" && !secret && <KeyFields state={state} />}
      {method === "credential" && (
        <CredentialFields
          state={state}
          credentials={allCredentials}
          onEditCredential={onEditCredential}
        />
      )}
      <ProviderFields state={state} host={host} current={current} />
      {method === "agent" && <AgentFields state={state} />}

      {!compact && (
        <MoreSignIn state={state} method={method}>
          {canSaveAsCredential(state, host, method) && (
            <QuickCredential
              state={state}
              host={host}
              method={method}
              adminTargetUserId={adminTargetUserId}
              onCreated={pickCreated}
            />
          )}
        </MoreSignIn>
      )}
    </>
  );
}
