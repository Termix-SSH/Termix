import { credentialsChanged } from "@/lib/change-events";
import { featureSettings, patchFeatureSettings } from "@/lib/feature-settings";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button, ButtonGroup, IconButton } from "@/components/button";
import { FormActions, FormRow } from "@/components/form-row";
import { AdvancedBlock } from "@/components/section-card";
import { PencilIcon, UploadIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { Textarea } from "@/components/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { HostOnly } from "@/components/host-default-badge";
import {
  PluginComponent,
  usePluginComponent,
} from "@/plugin-host/component-registry";
import { isSecretManagerReference } from "@/lib/secret-reference";
import { useSshAuthEditors } from "@/registry/auth-registry";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { useInstalledPlugins } from "@/hooks/use-installed-plugins";
import { SshAuthProviderFields } from "@/hosts/SshAuthProviderFields";
import {
  adminCreateUserCredential,
  adminGetHostPassword,
} from "@/api/admin-user-data-api";
import { createCredential, getHostPassword } from "@/api/credentials-api";
import { getUserInfo } from "@/api/auth-api";
import type { Host } from "@/types/ui-types";
import type { PluginSettingsField } from "../../../../backend/plugins/sdk/manifest";
import type { HostAuthType } from "../host-form-data";
import type { HostFormState } from "../use-host-form";
import { ConnectFactorSwitch } from "../connect-factor";
import { Choice, Field, SwitchField } from "../fields";
import {
  toCredentialOption,
  type CredentialOption,
} from "../quick-created-credential";

// The ones most people pick. The rest are one click away in Other methods.
const CORE_METHODS = ["password", "key", "credential"];

/** The built-in feature that keeps the Warpgate switch in its host settings. */
const WARPGATE = "warpgate";

const KEY_TYPES = [
  "auto",
  "ssh-rsa",
  "ssh-ed25519",
  "ecdsa-sha2-nistp256",
  "ecdsa-sha2-nistp384",
  "ecdsa-sha2-nistp521",
  "ssh-dss",
  "ssh-rsa-sha2-256",
  "ssh-rsa-sha2-512",
];
const KEY_TYPE_NAMES: Record<string, string> = {
  "ssh-rsa": "RSA",
  "ssh-ed25519": "Ed25519",
  "ecdsa-sha2-nistp256": "ECDSA P-256",
  "ecdsa-sha2-nistp384": "ECDSA P-384",
  "ecdsa-sha2-nistp521": "ECDSA P-521",
  "ssh-dss": "DSA",
  "ssh-rsa-sha2-256": "RSA SHA2-256",
  "ssh-rsa-sha2-512": "RSA SHA2-512",
};

/** What a reference box shows: a saved secret is not a reference. */
const secretValue = (value: string, saved: string) =>
  value === saved ? "" : value;

/** A saved secret shows as an empty box that says it is saved. */
function SecretInput({
  id,
  value,
  saved,
  savedLabel,
  placeholder,
  onChange,
}: {
  id?: string;
  value: string;
  saved: string;
  savedLabel: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <PasswordInput
      id={id}
      placeholder={value === saved ? savedLabel : placeholder}
      value={value === saved ? "" : value}
      onChange={(event) => onChange(event.target.value)}
      onGenerate={onChange}
    />
  );
}

export interface LoginSectionProps {
  state: HostFormState;
  host: Host | null;
  credentials: CredentialOption[];
  adminTargetUserId?: string;
  onEditCredential?: (credentialId: string) => void;
  /** First run: only what is needed to reach the host. */
  compact?: boolean;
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
  const { form, setField, setForm, setDirty, defaultsMode, lockLogin } = state;
  const ids = useId();
  const warpgateShown = useInstalledPlugins().some(
    (plugin) => plugin.id === WARPGATE && plugin.enabled,
  );
  const warpgateOn = featureSettings(form, WARPGATE).useWarpgate === true;
  const setWarpgate = (on: boolean) =>
    state.updateForm(patchFeatureSettings(WARPGATE, { useWarpgate: on }));
  const editors = useSshAuthEditors();
  const providers = useSshAuthProviders();
  const [externalUser, setExternalUser] = useState(false);
  const secretManagerReady = !!usePluginComponent("credentials.secretManager");
  // A choice of the form, not an auth type: the host still saves password or
  // key, holding a reference. Read once, so typing a reference by hand into a
  // password box never swaps the fields under the cursor.
  const [secretPicked, setSecretPicked] = useState(
    () =>
      (form.authType === "password" &&
        isSecretManagerReference(form.password)) ||
      (form.authType === "key" && isSecretManagerReference(form.key)),
  );
  const [quickName, setQuickName] = useState<string | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickCreated, setQuickCreated] = useState<CredentialOption | null>(
    null,
  );

  useEffect(() => {
    getUserInfo()
      .then((info) => setExternalUser(!!info.is_external))
      .catch(() => {});
  }, []);

  const current = providers.find(form.authType);
  // A host saved with an old alias shows as the type that replaced it.
  const method: string = current?.type ?? form.authType;
  const activeEditor = editors.find((editor) => editor.id === method);
  const ActiveEditor = activeEditor?.component;
  const methodLabel = (type: string) => {
    const option = providers.find(type);
    if (option?.editorTitleKey) return t(option.editorTitleKey);
    if (option?.labelKey) return t(option.labelKey, { defaultValue: type });
    return type;
  };
  // A default never carries a login of its own, and a credential belongs to
  // one user, so the server level cannot hold one.
  const selectable = providers.providers
    .filter((option) => option.available)
    .map((option) => option.type)
    .filter(
      (type) =>
        !defaultsMode ||
        (type !== "password" &&
          type !== "key" &&
          (type !== "credential" || state.defaults.level !== "admin")),
    );
  const coreMethods = CORE_METHODS.filter((type) => selectable.includes(type));
  const otherMethods = selectable.filter(
    (type) => !CORE_METHODS.includes(type),
  );
  // A host default never carries a login.
  const secretOffered = secretManagerReady && selectable.includes("password");
  const secret =
    secretOffered &&
    secretPicked &&
    (method === "password" || method === "key");
  const missingNotice =
    providers.loaded && method && !current?.available
      ? current?.missingPlugin
        ? t("hosts.authTypeNeedsPlugin", {
            type: method,
            plugin: current.missingPlugin.name,
          })
        : t("hosts.authTypeUnknown", { type: method })
      : null;

  const allCredentials =
    quickCreated && !credentials.some((c) => c.id === quickCreated.id)
      ? [...credentials, quickCreated]
      : credentials;
  const selectedCredential = allCredentials.find(
    (c) => String(c.id) === String(form.credentialId),
  );

  const canQuickCreate =
    !state.isShared &&
    !defaultsMode &&
    (method === "password"
      ? !!form.password || !!host?.hasPassword
      : method === "key" &&
        ((!!form.key && form.key !== "existing_key") || !!host?.hasKey));

  const quickCreate = async () => {
    const name = quickName?.trim();
    if (!name) {
      toast.error(t("hosts.credentialNameRequired"));
      return;
    }
    setQuickBusy(true);
    try {
      const fetchField = (field: "password" | "key" | "keyPassword") =>
        adminTargetUserId
          ? adminGetHostPassword(adminTargetUserId, Number(host?.id), field)
          : getHostPassword(Number(host?.id), field);
      const data: Record<string, unknown> = {
        name,
        username: form.username || null,
        folder: form.folder || null,
      };
      if (method === "password") {
        data.authType = "password";
        data.password =
          form.password && form.password !== "existing_password"
            ? form.password
            : host?.hasPassword
              ? await fetchField("password")
              : null;
      } else {
        data.authType = "key";
        data.key =
          form.key && form.key !== "existing_key"
            ? form.key
            : host?.hasKey
              ? await fetchField("key")
              : null;
        data.keyPassword =
          form.keyPassword && form.keyPassword !== "existing_key_password"
            ? form.keyPassword
            : host?.hasKeyPassword
              ? await fetchField("keyPassword")
              : null;
        data.password =
          form.password && form.password !== "existing_password"
            ? form.password
            : null;
      }
      const created = adminTargetUserId
        ? await adminCreateUserCredential(adminTargetUserId, data)
        : await createCredential(data);
      const credential = toCredentialOption(created);
      if (!credential) throw new Error(t("hosts.failedToSaveCredential"));
      setQuickCreated(credential);
      // The host now points at the new credential, which still needs a save.
      setDirty(true);
      setForm((before) => ({
        ...before,
        authType: "credential",
        credentialId: credential.id,
      }));
      toast.success(t("hosts.credentialCreated"));
      if (!adminTargetUserId) {
        credentialsChanged.notify();
      }
      setQuickName(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : null;
      toast.error(message || t("hosts.failedToSaveCredential"));
    } finally {
      setQuickBusy(false);
    }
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

  const methodButton = (type: string) => (
    <Button
      key={type}
      role="radio"
      aria-checked={method === type && !secret}
      disabled={lockLogin}
      onClick={() => {
        setSecretPicked(false);
        setField("authType", type as HostAuthType);
      }}
    >
      {methodLabel(type)}
    </Button>
  );

  const quickForm = (
    <FormRow
      label={t("hosts.friendlyNameLabel")}
      htmlFor={`${ids}-quick`}
      hint={t("hosts.createCredentialFromHostDesc")}
    >
      <Input
        id={`${ids}-quick`}
        autoFocus
        placeholder={t("placeholders.credentialName")}
        value={quickName ?? ""}
        onChange={(event) => setQuickName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void quickCreate();
        }}
      />
      <div className="flex gap-2">
        <Button busy={quickBusy} onClick={() => void quickCreate()}>
          {t("hosts.addCredentialBtn")}
        </Button>
        <Button
          variant="ghost"
          disabled={quickBusy}
          onClick={() => setQuickName(null)}
        >
          {t("hosts.cancelBtn")}
        </Button>
      </div>
    </FormRow>
  );

  const usernameLocked =
    method === "credential" &&
    !!selectedCredential?.username &&
    !form.overrideCredentialUsername;

  return (
    <>
      <Field
        label={t("hostEditor.signInWith")}
        settingKey="core.auth"
        hint={lockLogin ? t("hosts.sharing.ownerOnlyControl") : undefined}
        error={missingNotice}
      >
        <div
          role="radiogroup"
          aria-label={t("hostEditor.signInWith")}
          className="flex flex-wrap items-center gap-2"
        >
          <ButtonGroup>{coreMethods.map(methodButton)}</ButtonGroup>
          {secretOffered && (
            <ButtonGroup>
              <Button
                role="radio"
                aria-checked={secret}
                disabled={lockLogin}
                onClick={() => {
                  setSecretPicked(true);
                  if (method !== "password" && method !== "key") {
                    setField("authType", "password");
                  }
                }}
              >
                {t("hostEditor.secretManager")}
              </Button>
            </ButtonGroup>
          )}
          {/* Its own group, so it wraps instead of scrolling out of sight. */}
          {otherMethods.includes(method) && (
            <ButtonGroup>{methodButton(method)}</ButtonGroup>
          )}
          {otherMethods.filter((type) => type !== method).length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" disabled={lockLogin}>
                  {t("hostEditor.otherMethods")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {otherMethods
                  .filter((type) => type !== method)
                  .map((type) => (
                    <DropdownMenuItem
                      key={type}
                      onSelect={() =>
                        setField("authType", type as HostAuthType)
                      }
                    >
                      {methodLabel(type)}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </Field>

      <Field
        label={t("hosts.username")}
        settingKey="core.username"
        htmlFor={`${ids}-user`}
        hint={
          externalUser
            ? t("hosts.externalUsernameHint")
            : activeEditor?.hintKey
              ? t(activeEditor.hintKey)
              : current?.pluginId !== "core" && current?.descriptionKey
                ? t(current.descriptionKey)
                : undefined
        }
      >
        <Input
          id={`${ids}-user`}
          placeholder="root"
          autoComplete="off"
          value={form.username}
          disabled={usernameLocked}
          onChange={(event) => setField("username", event.target.value)}
        />
      </Field>

      {secret && (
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
      )}

      {method === "password" && !secret && (
        <FormRow label={t("hosts.password")} htmlFor={`${ids}-password`}>
          <SecretInput
            id={`${ids}-password`}
            value={form.password}
            saved="existing_password"
            savedLabel={t("hosts.passwordSaved")}
            onChange={(value) => setField("password", value)}
          />
        </FormRow>
      )}

      {method === "key" && !secret && (
        <>
          <FormRow
            label={t("hosts.sshPrivateKey")}
            htmlFor={`${ids}-key`}
            hint={
              form.key === "existing_key"
                ? `${t("hosts.keySaved")}. ${t("hosts.keyReplaceNotice")}`
                : undefined
            }
          >
            <Textarea
              id={`${ids}-key`}
              rows={4}
              spellCheck={false}
              className="font-mono"
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
              value={form.key === "existing_key" ? "" : form.key}
              onChange={(event) => setField("key", event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <label>
                  <UploadIcon />
                  {t("hostEditor.keyFromFile")}
                  <input
                    type="file"
                    accept=".pem,.key,.ppk,.txt"
                    className="sr-only"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setField("key", await file.text());
                      event.target.value = "";
                    }}
                  />
                </label>
              </Button>
              {form.key && (
                <Button variant="ghost" onClick={() => setField("key", "")}>
                  {form.key === "existing_key"
                    ? t("hosts.replaceKey")
                    : t("hosts.clearKey")}
                </Button>
              )}
            </div>
          </FormRow>
          <FormRow label={t("hosts.keyPassphrase")} htmlFor={`${ids}-pass`}>
            <SecretInput
              id={`${ids}-pass`}
              value={form.keyPassword}
              saved="existing_key_password"
              savedLabel={t("hosts.keyPassphraseSaved")}
              placeholder={t("hosts.optional")}
              onChange={(value) => setField("keyPassword", value)}
            />
          </FormRow>
        </>
      )}

      {method === "credential" && (
        <>
          <FormRow
            label={t("hosts.storedCredential")}
            hint={lockLogin ? t("hosts.sharing.ownerOnlyControl") : undefined}
          >
            <div className="flex gap-2">
              <div className="min-w-0 flex-1">
                <Choice
                  label={t("hosts.storedCredential")}
                  value={String(form.credentialId ?? "")}
                  disabled={lockLogin}
                  placeholder={t("hosts.selectACredential")}
                  onChange={(id) => {
                    setField("credentialId", id);
                    if (!form.overrideCredentialUsername) {
                      const chosen = allCredentials.find((c) => c.id === id);
                      if (chosen?.username)
                        setField("username", chosen.username);
                    }
                  }}
                  options={[
                    { value: "", label: t("hosts.selectACredential") },
                    ...allCredentials.map((c) => ({
                      value: String(c.id),
                      label: c.username ? `${c.name} (${c.username})` : c.name,
                    })),
                  ]}
                />
              </div>
              {onEditCredential && form.credentialId && (
                <IconButton
                  variant="normal"
                  label={t("hosts.editCredentialAction")}
                  onClick={() => onEditCredential(String(form.credentialId))}
                >
                  <PencilIcon />
                </IconButton>
              )}
            </div>
          </FormRow>
          {selectedCredential?.username && (
            <SwitchField
              label={t("hosts.overrideCredentialUsername")}
              hint={t("hosts.overrideCredentialUsernameDesc")}
              checked={form.overrideCredentialUsername}
              onChange={(on) => {
                setField("overrideCredentialUsername", on);
                if (!on) setField("username", selectedCredential.username);
              }}
            />
          )}
        </>
      )}

      {!ActiveEditor &&
        current?.available &&
        current.pluginId !== "core" &&
        current.fields.length > 0 && (
          <SshAuthProviderFields
            pluginId={current.pluginId}
            hostId={host?.id ? Number(host.id) : undefined}
            fields={current.fields as unknown as PluginSettingsField[]}
          />
        )}
      {ActiveEditor && (
        <ActiveEditor
          form={form}
          setField={
            setField as unknown as (key: string, value: unknown) => void
          }
        />
      )}

      {method === "agent" && (
        <>
          <FormRow
            label={t("hosts.agentSocketPathLabel")}
            htmlFor={`${ids}-sock`}
            hint={t("hosts.agentSocketPathHint")}
          >
            <Input
              id={`${ids}-sock`}
              placeholder={t("hosts.agentSocketPathPlaceholder")}
              value={form.agentSocketPath}
              onChange={(event) =>
                setField("agentSocketPath", event.target.value)
              }
            />
          </FormRow>
          <FormRow
            label={t("hosts.agentIdentityLabel")}
            htmlFor={`${ids}-ident`}
            hint={t("hosts.agentIdentityHint")}
          >
            <Input
              id={`${ids}-ident`}
              placeholder={t("hosts.agentIdentityPlaceholder")}
              value={form.agentIdentity}
              onChange={(event) =>
                setField("agentIdentity", event.target.value)
              }
            />
          </FormRow>
        </>
      )}

      {!compact && (
        <AdvancedBlock title={t("hostEditor.moreSignIn")}>
          {method === "key" && (
            <>
              <FormRow
                label={t("hostEditor.passwordOptional")}
                htmlFor={`${ids}-keypw`}
              >
                <SecretInput
                  id={`${ids}-keypw`}
                  value={form.password}
                  saved="existing_password"
                  savedLabel={t("hosts.passwordSaved")}
                  onChange={(value) => setField("password", value)}
                />
              </FormRow>
              <FormRow label={t("hosts.keyTypeLabel")}>
                <Choice
                  label={t("hosts.keyTypeLabel")}
                  value={form.keyType}
                  onChange={(value) => setField("keyType", value)}
                  options={KEY_TYPES.map((type) => ({
                    value: type,
                    label:
                      type === "auto"
                        ? t("hosts.keyTypeAuto")
                        : KEY_TYPE_NAMES[type],
                  }))}
                />
              </FormRow>
            </>
          )}
          {method === "credential" && (
            <HostOnly>
              <FormRow
                label={t("hostEditor.passwordOptional")}
                htmlFor={`${ids}-credpw`}
              >
                <SecretInput
                  id={`${ids}-credpw`}
                  value={form.password}
                  saved="existing_password"
                  savedLabel={t("hosts.passwordSaved")}
                  onChange={(value) => setField("password", value)}
                />
              </FormRow>
            </HostOnly>
          )}
          {canQuickCreate && quickName === null && (
            <FormActions>
              <Button
                onClick={() => setQuickName(form.name || form.username || "")}
              >
                {t("hosts.createCredentialFromHostBtn")}
              </Button>
            </FormActions>
          )}
          {quickName !== null && quickForm}
          <HostOnly>
            <SwitchField
              label={t("hosts.shareSshAuthLabel")}
              hint={t("hosts.shareSshAuthDesc")}
              checked={form.shareSshAuth}
              onChange={(on) => setField("shareSshAuth", on)}
            />
          </HostOnly>
          <SwitchField
            label={t("hosts.forceKeyboardInteractiveLabel")}
            hint={t("hosts.forceKeyboardInteractiveShortDesc")}
            settingKey="core.forceKeyboardInteractive"
            checked={form.forceKeyboardInteractive}
            onChange={(on) => setField("forceKeyboardInteractive", on)}
          />
          {warpgateShown && (
            <HostOnly>
              <SwitchField
                label={t("hostEditor.warpgate")}
                hint={t("hostEditor.warpgateHint")}
                checked={warpgateOn}
                onChange={setWarpgate}
              />
            </HostOnly>
          )}
          <ConnectFactorSwitch state={state} />
          <HostOnly>
            <FormRow
              label={t("hosts.sudoPasswordLabel")}
              htmlFor={`${ids}-sudo`}
              hint={t("hosts.sudoPasswordDesc")}
            >
              <SecretInput
                id={`${ids}-sudo`}
                value={form.sudoPassword}
                saved="existing_sudo_password"
                savedLabel={t("hosts.sudoPasswordSaved")}
                onChange={(value) => setField("sudoPassword", value)}
              />
            </FormRow>
          </HostOnly>
        </AdvancedBlock>
      )}
    </>
  );
}
