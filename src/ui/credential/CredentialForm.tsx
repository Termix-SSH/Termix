import "@/i18n/parts/credentials";
import "@/i18n/parts/credential-checks";
import { credentialsChanged } from "@/lib/change-events";
import { lazy, Suspense, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button, ButtonGroup } from "@/components/button";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { CopyIcon, UploadIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { SectionCard, SectionColumns } from "@/components/section-card";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import { copyToClipboard } from "@/lib/clipboard";
import { isSecretManagerReference } from "@/lib/secret-reference";
import { isElectron } from "@/lib/electron";
import {
  PluginComponent,
  usePluginComponent,
} from "@/plugin-host/component-registry";
import {
  createCredential,
  derivePublicKey,
  duplicateCredential,
  generateSshKey,
  getCredentialDetails,
  updateCredential,
  type SshKeyKind,
} from "@/api/credentials-api";
import {
  adminCreateUserCredential,
  adminUpdateUserCredential,
} from "@/api/admin-user-data-api";
import { FolderPathPicker } from "@/hosts/FolderPathPicker";
import { useHostPolicy } from "@/hosts/use-host-policy";
import { Choice, TagEditor } from "@/hosts/editor/fields";
import type { Credential, Host } from "@/types/ui-types";
import { saveMerged } from "@/edit-conflict/save";
import { useConflict } from "@/edit-conflict/use-conflict";
import { mapCredentials } from "@/sidebar/HostManagerData";
import {
  CREDENTIAL_LABELS,
  credentialEditOf,
  credentialEditShape,
  credentialPartText,
  storedFor,
  type CredentialEdit,
} from "./credential-edit-shape";
import {
  credentialFormErrors,
  credentialPayload,
  credentialToForm,
  type CredentialForm as FormValues,
} from "./credential-form-data";
import { DeployKeyRow } from "./DeployKeyRow";
import { attentionOf } from "./credential-attention";
import { CredentialAgeRows, CredentialWarnings } from "./CredentialAgeRows";
import type { CredentialHealth } from "@/types/credential-health";

const KEY_KINDS: { value: SshKeyKind; label: string }[] = [
  { value: "ssh-ed25519", label: "Ed25519" },
  { value: "ssh-rsa", label: "RSA 4096" },
  { value: "ecdsa-sha2-nistp256", label: "ECDSA P-256" },
];

const EditConflictView = lazy(() =>
  import("@/edit-conflict/EditConflictView").then((module) => ({
    default: module.EditConflictView<CredentialEdit>,
  })),
);

async function readFile(file: File | undefined): Promise<string | null> {
  return file ? (await file.text()).trim() : null;
}

export interface CredentialFormProps {
  credential: Credential | null;
  folders: string[];
  hosts: Host[];
  adminTargetUserId?: string;
  /** Set when opened from a host's login: offers Save as new for it. */
  forHost?: Host | null;
  /** What the server found wrong with this one, such as a reused password. */
  health?: CredentialHealth[string];
  onDirtyChange?: (dirty: boolean) => void;
  /** Opened over the list in the same tab: Escape and back cancel. */
  subPage?: boolean;
  title?: string;
  onDone: (
    saved: Record<string, unknown> | null,
    options?: { savedAsNew?: boolean },
  ) => void;
}

/** Add or edit one credential, in the same form look as a host. */
export function CredentialForm({
  credential,
  folders,
  hosts,
  adminTargetUserId,
  forHost,
  health,
  onDirtyChange,
  subPage = false,
  title,
  onDone,
}: CredentialFormProps) {
  const { t } = useTranslation();
  const ids = { name: useId(), user: useId(), pass: useId(), key: useId() };
  const policy = useHostPolicy();
  const [form, setForm] = useState<FormValues>(() =>
    credentialToForm(credential),
  );
  const [stored, setStored] = useState(() => storedFor(credential));
  const { ask, question } = useConflict<CredentialEdit>();
  const [saving, setSaving] = useState<"save" | "new" | null>(null);
  const [touched, setTouched] = useState(false);
  const [kind, setKind] = useState<SshKeyKind>("ssh-ed25519");
  const [making, setMaking] = useState(false);
  const secretManagerReady = !!usePluginComponent("credentials.secretManager");
  // A choice of the form: the credential still saves a password or a key,
  // holding a reference.
  const [secretPicked, setSecretPicked] = useState(
    () => !!(credential?.secretRefs?.password || credential?.secretRefs?.key),
  );
  const [secretUse, setSecretUse] = useState<"password" | "key">(() =>
    credential?.type === "key" ? "key" : "password",
  );
  const keyFile = useRef<HTMLInputElement>(null);
  const certFile = useRef<HTMLInputElement>(null);
  const isNew = !credential;
  const secret = secretManagerReady && secretPicked;
  // With a password from a secret manager, a saved key goes away.
  const kept =
    secret && secretUse === "password" ? { ...stored, hasKey: false } : stored;
  // The reference box is not masked, so a saved password never shows in it.
  const referencePassword =
    form.passwordChanged || isSecretManagerReference(form.password)
      ? form.password
      : "";
  const values =
    secret && secretUse === "password"
      ? { ...form, key: "", password: referencePassword, passwordChanged: true }
      : form;
  const errors: ReturnType<typeof credentialFormErrors> = credentialFormErrors(
    values,
    kept,
  );
  if (secret && !(secretUse === "password" ? values.password : values.key)) {
    errors.secret = "credentials.referenceRequired";
  }
  const hasErrors = !!(errors.name || errors.secret);

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    onDirtyChange?.(true);
  };

  const showPassword = async () => {
    if (!credential) return;
    try {
      const full = (await getCredentialDetails(Number(credential.id))) as {
        password?: string;
        hasKey?: boolean;
        hasKeyPassword?: boolean;
      };
      setStored((before) => ({
        ...before,
        hasPassword: !!full.password,
        hasKey: !!full.hasKey,
        hasKeyPassword: !!full.hasKeyPassword,
      }));
      setForm((prev) => ({
        ...prev,
        password: full.password ?? "",
        passwordChanged: false,
      }));
    } catch {
      toast.error(t("credentials.loadFailed"));
    }
  };

  const makeKey = async () => {
    setMaking(true);
    try {
      const pair = await generateSshKey({
        type: kind,
        passphrase: form.passphrase || undefined,
        comment: form.name.trim() || undefined,
      });
      setForm((prev) => ({
        ...prev,
        key: pair.privateKey,
        publicKey: pair.publicKey,
        passphraseChanged: true,
      }));
      onDirtyChange?.(true);
    } catch {
      toast.error(t("credentials.makeKeyFailed"));
    } finally {
      setMaking(false);
    }
  };

  const fillPublicKey = async () => {
    const publicKey = await derivePublicKey(form.key, form.passphrase);
    if (publicKey) set("publicKey", publicKey);
    else toast.error(t("credentials.publicKeyFailed"));
  };

  const save = async (asNew: boolean) => {
    setTouched(true);
    if (hasErrors || saving) return;
    setSaving(asNew ? "new" : "save");
    try {
      const data = credentialPayload(values, kept, isNew || asNew);
      let saved: Record<string, unknown>;
      let taken: string[] = [];
      if (asNew && credential) {
        saved = await duplicateCredential(Number(credential.id), data);
      } else if (credential) {
        const result = await saveMerged<
          CredentialEdit,
          Record<string, unknown>
        >({
          shape: credentialEditShape,
          base: credentialEditOf(credential),
          mine: { form: values, stored: kept },
          version: credential.editVersion,
          send: (edit, editVersion) => {
            const body = {
              ...credentialPayload(edit.form, edit.stored, false),
              editVersion,
            };
            const id = Number(credential.id);
            return adminTargetUserId
              ? adminUpdateUserCredential(adminTargetUserId, id, body)
              : updateCredential(id, body);
          },
          read: (current) => ({
            value: credentialEditOf(mapCredentials([current])[0]),
            version: current.editVersion,
          }),
          ask,
        });
        if (!result) return;
        ({ saved, taken } = result);
      } else {
        saved = adminTargetUserId
          ? await adminCreateUserCredential(adminTargetUserId, data)
          : await createCredential(data);
      }
      if (taken.length > 0) await import("@/i18n/parts/edit-conflict");
      toast.success(
        asNew
          ? t("hosts.credentialSavedAsNew")
          : t(
              credential
                ? "hosts.credentialUpdated"
                : "hosts.credentialCreated",
            ),
        taken.length > 0
          ? {
              description: t("editConflict.merged", {
                fields: taken
                  .map((part) => t(CREDENTIAL_LABELS[part]))
                  .join(", "),
              }),
            }
          : undefined,
      );
      if (!adminTargetUserId) {
        credentialsChanged.notify();
      }
      onDirtyChange?.(false);
      onDone(saved, { savedAsNew: asNew });
    } catch (error) {
      const message = error instanceof Error ? error.message : null;
      toast.error(message || t("hosts.failedToSaveCredential"));
    } finally {
      setSaving(null);
    }
  };

  const keptHint = (has: boolean) =>
    !isNew && has ? t("credentials.savedLeaveEmpty") : undefined;

  const errorCount = [errors.name, errors.secret].filter(Boolean).length;

  // The warnings follow the form, so a new key is judged before it is saved.
  const found = form.key || form.passwordChanged ? undefined : health;
  const attention = attentionOf(
    {
      ...(credential ?? { id: "", name: "", username: "" }),
      type: form.key.trim() || stored.hasKey ? "key" : "password",
      publicKey: form.publicKey,
      certPublicKey: form.certPublicKey,
    },
    found && credential ? { [credential.id]: found } : {},
  );

  const general = (
    <SectionCard title={t("credentials.sectionGeneral")}>
      <FormRow label={t("hosts.folder")}>
        <FolderPathPicker
          value={form.folder}
          onChange={(path) => set("folder", path)}
          folderPaths={folders}
        />
      </FormRow>
      <FormRow label={t("hosts.descriptionLabel")}>
        <Input
          aria-label={t("hosts.descriptionLabel")}
          placeholder={t("placeholders.optionalDetails")}
          value={form.description}
          onChange={(event) => set("description", event.target.value)}
        />
      </FormRow>
      <TagEditor
        tags={form.tags}
        onChange={(tags) => set("tags", tags)}
        input={form.tagInput}
        onInput={(value) => setForm((prev) => ({ ...prev, tagInput: value }))}
      />
      {isNew && !adminTargetUserId && isElectron() && (
        <FormRow
          label={t("sharing.deviceLogin.keepOnDevice")}
          hint={t("sharing.deviceLogin.keepOnDeviceDesc")}
        >
          <Switch
            aria-label={t("sharing.deviceLogin.keepOnDevice")}
            checked={form.localOnly}
            onCheckedChange={(value) => set("localOnly", value)}
          />
        </FormRow>
      )}
    </SectionCard>
  );

  return (
    <FormPage
      title={
        title ??
        (credential
          ? t("credentials.editTitle", { name: credential.name })
          : t("credentials.addCredential"))
      }
      subPage={subPage}
      onCancel={() => onDone(null)}
      actions={
        <>
          <Button
            variant="primary"
            busy={saving === "save"}
            disabled={!!saving}
            onClick={() => void save(false)}
          >
            {t("common.save")}
          </Button>
          {forHost && credential && !adminTargetUserId && (
            <Button
              busy={saving === "new"}
              disabled={!!saving}
              title={t("hosts.saveCredentialAsNewDesc")}
              onClick={() => void save(true)}
            >
              {t("hosts.saveCredentialAsNewBtn")}
            </Button>
          )}
        </>
      }
      status={
        touched &&
        errorCount > 0 && (
          <ErrorLine>
            {t("hostEditor.fixErrors", { count: errorCount })}
          </ErrorLine>
        )
      }
      end={
        <Button
          variant="ghost"
          disabled={!!saving}
          onClick={() => onDone(null)}
        >
          {t("common.cancel")}
        </Button>
      }
    >
      {policy.credentialStorage === false && (
        <p className="text-normal text-fg-dim">
          {t("admin.credentialStorageOff")}
        </p>
      )}
      <SectionColumns
        side={
          <>
            {general}
            {credential && stored.hasKey && !adminTargetUserId && (
              <SectionCard title={t("credentials.deployTitle")}>
                <DeployKeyRow credentialId={credential.id} hosts={hosts} />
              </SectionCard>
            )}
          </>
        }
      >
        <SectionCard title={t("hostEditor.signIn")}>
          <CredentialWarnings items={attention} />
          <FormRow
            label={t("hosts.friendlyNameLabel")}
            htmlFor={ids.name}
            error={touched && errors.name ? t(errors.name) : undefined}
          >
            <Input
              id={ids.name}
              autoFocus={isNew}
              placeholder={t("placeholders.credentialName")}
              value={form.name}
              onChange={(event) => set("name", event.target.value)}
            />
          </FormRow>
          <FormRow label={t("hosts.username")} htmlFor={ids.user}>
            <Input
              id={ids.user}
              placeholder={t("placeholders.sshUsername")}
              value={form.username}
              onChange={(event) => set("username", event.target.value)}
            />
          </FormRow>
          {secretManagerReady && (
            <FormRow label={t("hostEditor.signInWith")}>
              <ButtonGroup
                label={t("hostEditor.signInWith")}
                value={secret ? "manager" : "typed"}
                onChange={(next: string) => {
                  setSecretPicked(next === "manager");
                  onDirtyChange?.(true);
                }}
                items={[
                  { value: "typed", label: t("credentials.typedHere") },
                  { value: "manager", label: t("hostEditor.secretManager") },
                ]}
              />
            </FormRow>
          )}
          {secret && (
            <PluginComponent
              id="credentials.secretManager"
              canManage={false}
              use={secretUse}
              onUse={(use: "password" | "key") => {
                setSecretUse(use);
                onDirtyChange?.(true);
              }}
              password={referencePassword}
              onPassword={(value: string) => {
                setForm((prev) => ({
                  ...prev,
                  password: value,
                  passwordChanged: true,
                }));
                onDirtyChange?.(true);
              }}
              privateKey={form.key}
              privateKeySaved={stored.hasKey && !form.key}
              onPrivateKey={(value: string) => set("key", value)}
              passphrase={form.passphrase}
              onPassphrase={(value: string) => {
                setForm((prev) => ({
                  ...prev,
                  passphrase: value,
                  passphraseChanged: true,
                }));
                onDirtyChange?.(true);
              }}
              onUsername={(value: string) => set("username", value)}
            />
          )}
          {secret && touched && errors.secret && (
            <FormRow label="">
              <ErrorLine>{t(errors.secret)}</ErrorLine>
            </FormRow>
          )}
          {!secret && (
            <FormRow
              label={t("hosts.password")}
              htmlFor={ids.pass}
              hint={keptHint(stored.hasPassword)}
              error={touched && errors.secret ? t(errors.secret) : undefined}
            >
              <div className="flex gap-2">
                <PasswordInput
                  id={ids.pass}
                  className="flex-1"
                  value={form.password}
                  onGenerate={(value) => {
                    setForm((prev) => ({
                      ...prev,
                      password: value,
                      passwordChanged: true,
                    }));
                    onDirtyChange?.(true);
                  }}
                  onChange={(event) => {
                    setForm((prev) => ({
                      ...prev,
                      password: event.target.value,
                      passwordChanged: true,
                    }));
                    onDirtyChange?.(true);
                  }}
                />
                {!isNew && stored.hasPassword && !form.password && (
                  <Button onClick={() => void showPassword()}>
                    {t("credentials.showSaved")}
                  </Button>
                )}
              </div>
            </FormRow>
          )}
          <CredentialAgeRows
            saved={credential}
            certificate={
              form.key.trim() || stored.hasKey ? form.certPublicKey : ""
            }
            reminder={form.reminder}
            reminderDate={form.reminderDate}
            onReminder={(value) => set("reminder", value)}
            onReminderDate={(value) => set("reminderDate", value)}
          />
        </SectionCard>

        {(!secret || secretUse === "key") && (
          <SectionCard title={t("hosts.sshPrivateKey")}>
            {!secret && (
              <>
                <FormRow label={t("credentials.makeKey")}>
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <Choice
                        label={t("credentials.keyKind")}
                        value={kind}
                        onChange={(value) => setKind(value as SshKeyKind)}
                        options={KEY_KINDS}
                      />
                    </div>
                    <Button busy={making} onClick={() => void makeKey()}>
                      {t("credentials.makeKeyButton")}
                    </Button>
                  </div>
                </FormRow>
                <FormRow
                  label={t("hosts.sshPrivateKey")}
                  htmlFor={ids.key}
                  hint={keptHint(stored.hasKey)}
                  error={
                    touched && errors.secret ? t(errors.secret) : undefined
                  }
                >
                  <Textarea
                    id={ids.key}
                    rows={6}
                    className="font-mono"
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    value={form.key}
                    onChange={(event) => set("key", event.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => keyFile.current?.click()}>
                      <UploadIcon />
                      {t("hostEditor.keyFromFile")}
                    </Button>
                  </div>
                  <input
                    ref={keyFile}
                    type="file"
                    accept=".pem,.key,.ppk,.txt"
                    className="hidden"
                    onChange={async (event) => {
                      const text = await readFile(event.target.files?.[0]);
                      if (text !== null) set("key", text);
                      event.target.value = "";
                    }}
                  />
                </FormRow>
                <FormRow
                  label={t("hosts.keyPassphraseOptional")}
                  hint={keptHint(stored.hasKey)}
                >
                  <PasswordInput
                    aria-label={t("hosts.keyPassphraseOptional")}
                    value={form.passphrase}
                    onGenerate={(value) => {
                      setForm((prev) => ({
                        ...prev,
                        passphrase: value,
                        passphraseChanged: true,
                      }));
                      onDirtyChange?.(true);
                    }}
                    onChange={(event) => {
                      setForm((prev) => ({
                        ...prev,
                        passphrase: event.target.value,
                        passphraseChanged: true,
                      }));
                      onDirtyChange?.(true);
                    }}
                  />
                </FormRow>
              </>
            )}
            <FormRow label={t("hosts.sshPublicKeyOptional")}>
              <Textarea
                aria-label={t("hosts.sshPublicKeyOptional")}
                rows={3}
                className="font-mono"
                placeholder="ssh-ed25519 AAAA..."
                value={form.publicKey}
                onChange={(event) => set("publicKey", event.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                {form.key.trim() && (
                  <Button size="sm" onClick={() => void fillPublicKey()}>
                    {t("credentials.publicKeyFromPrivate")}
                  </Button>
                )}
                <Button
                  size="sm"
                  disabled={!form.publicKey}
                  onClick={async () => {
                    if (await copyToClipboard(form.publicKey)) {
                      toast.success(t("hosts.publicKeyCopied"));
                    } else {
                      toast.error(t("common.copyFailed"));
                    }
                  }}
                >
                  <CopyIcon />
                  {t("common.copy")}
                </Button>
                <PluginComponent
                  id="credentials.publicKeyDeriver"
                  frameFit="inline"
                  privateKey={form.key}
                  passphrase={form.passphrase}
                  onDerived={(publicKey: string) => set("publicKey", publicKey)}
                />
              </div>
            </FormRow>
            <FormRow
              label={t("credentials.caCertificate")}
              hint={t("credentials.caCertificateDescription")}
            >
              <Textarea
                aria-label={t("credentials.caCertificate")}
                rows={2}
                className="font-mono"
                placeholder={t("credentials.pasteOrUploadCert")}
                value={form.certPublicKey}
                onChange={(event) => set("certPublicKey", event.target.value)}
              />
              <div className="flex gap-2">
                <Button size="sm" onClick={() => certFile.current?.click()}>
                  <UploadIcon />
                  {t("credentials.uploadCertFile")}
                </Button>
                {form.certPublicKey && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => set("certPublicKey", "")}
                  >
                    {t("credentials.clearCert")}
                  </Button>
                )}
              </div>
              <input
                ref={certFile}
                type="file"
                accept=".pub,.txt"
                className="hidden"
                onChange={async (event) => {
                  const text = await readFile(event.target.files?.[0]);
                  if (text !== null) set("certPublicKey", text);
                  event.target.value = "";
                }}
              />
            </FormRow>
            <PluginComponent
              id="credentials.keyGenerator"
              passphrase={form.passphrase}
              onGenerated={(pair: {
                privateKey: string;
                publicKey: string;
              }) => {
                setForm((prev) => ({
                  ...prev,
                  key: pair.privateKey,
                  publicKey: pair.publicKey,
                }));
                onDirtyChange?.(true);
              }}
            />
          </SectionCard>
        )}
      </SectionColumns>
      {question && (
        <Suspense fallback={null}>
          <EditConflictView
            question={question}
            label={(part) => t(CREDENTIAL_LABELS[part])}
            text={(edit, part) => credentialPartText(t, edit, part)}
            mono={["certPublicKey"]}
          />
        </Suspense>
      )}
    </FormPage>
  );
}
