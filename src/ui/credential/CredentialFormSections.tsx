import { useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { SshKeyKind } from "@/api/credentials-api";
import { Button, ButtonGroup } from "@/components/button";
import { ErrorLine, FormRow } from "@/components/form-row";
import { CopyIcon, UploadIcon } from "@/components/icons";
import { Input } from "@/components/input";
import { PasswordInput } from "@/components/password-input";
import { SectionCard } from "@/components/section-card";
import { Switch } from "@/components/switch";
import { Textarea } from "@/components/textarea";
import { FolderPathPicker } from "@/hosts/FolderPathPicker";
import { Choice, TagEditor } from "@/hosts/editor/fields";
import { copyToClipboard } from "@/lib/clipboard";
import { PluginComponent } from "@/plugin-host/component-registry";
import type { CredentialHealth } from "@/types/credential-health";
import type { Credential } from "@/types/ui-types";
import { CredentialAgeRows, CredentialWarnings } from "./CredentialAgeRows";
import { attentionOf } from "./credential-attention";
import { asksForPassword } from "./credential-form-data";
import type { CredentialFormModel } from "./use-credential-form";

const KEY_KINDS: { value: SshKeyKind; label: string }[] = [
  { value: "ssh-ed25519", label: "Ed25519" },
  { value: "ssh-rsa", label: "RSA 4096" },
  { value: "ecdsa-sha2-nistp256", label: "ECDSA P-256" },
];

async function readFile(file: File | undefined): Promise<string | null> {
  return file ? (await file.text()).trim() : null;
}

type Part = { model: CredentialFormModel };

export function GeneralSection({
  model,
  folders,
  canStayOnDevice,
}: Part & { folders: string[]; canStayOnDevice: boolean }) {
  const { t } = useTranslation();
  const { form, set, patch } = model;
  return (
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
        onInput={(value) => patch({ tagInput: value })}
      />
      {canStayOnDevice && (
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
}

function SecretManagerRow({ model }: Part) {
  const { form, stored, set, setTyped, secretUse, referencePassword } = model;
  return (
    <PluginComponent
      id="credentials.secretManager"
      canManage={false}
      use={secretUse}
      onUse={(use: "password" | "key") => {
        model.useSecretFor(use);
      }}
      password={referencePassword}
      onPassword={(value: string) => {
        setTyped("password", value);
      }}
      privateKey={form.key}
      privateKeySaved={stored.hasKey && !form.key}
      onPrivateKey={(value: string) => set("key", value)}
      passphrase={form.passphrase}
      onPassphrase={(value: string) => {
        setTyped("passphrase", value);
      }}
      onUsername={(value: string) => set("username", value)}
    />
  );
}

function PasswordRow({ model }: Part) {
  const { t } = useTranslation();
  const id = useId();
  const { form, stored, kept, errors, touched, isNew, setTyped, keptHint } =
    model;
  return (
    <FormRow
      label={t("hosts.password")}
      htmlFor={id}
      hint={
        asksForPassword(form, kept)
          ? t("credentials.asksForPassword")
          : keptHint(stored.hasPassword)
      }
      error={touched && errors.secret ? t(errors.secret) : undefined}
    >
      <div className="flex gap-2">
        <PasswordInput
          id={id}
          className="flex-1"
          value={form.password}
          onGenerate={(value) => {
            setTyped("password", value);
          }}
          onChange={(event) => {
            setTyped("password", event.target.value);
          }}
        />
        {!isNew && stored.hasPassword && !form.password && (
          <Button onClick={() => void model.showPassword()}>
            {t("credentials.showSaved")}
          </Button>
        )}
      </div>
    </FormRow>
  );
}

/** The name, the user and what signs in. */
export function SignInSection({
  model,
  credential,
  health,
}: Part & {
  credential: Credential | null;
  health?: CredentialHealth[string];
}) {
  const { t } = useTranslation();
  const ids = { name: useId(), user: useId() };
  const { form, stored, errors, touched, isNew, set, secret } = model;
  const hasKey = !!form.key.trim() || stored.hasKey;

  // The warnings follow the form, so a new key is judged before it is saved.
  const found = form.key || form.passwordChanged ? undefined : health;
  const attention = attentionOf(
    {
      ...(credential ?? { id: "", name: "", username: "" }),
      type: hasKey ? "key" : "password",
      publicKey: form.publicKey,
      certPublicKey: form.certPublicKey,
    },
    found && credential ? { [credential.id]: found } : {},
  );

  return (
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
      {model.secretManagerReady && (
        <FormRow label={t("hostEditor.signInWith")}>
          <ButtonGroup
            label={t("hostEditor.signInWith")}
            value={secret ? "manager" : "typed"}
            onChange={(next: string) => {
              model.pickSecretManager(next === "manager");
            }}
            items={[
              { value: "typed", label: t("credentials.typedHere") },
              { value: "manager", label: t("hostEditor.secretManager") },
            ]}
          />
        </FormRow>
      )}
      {secret && <SecretManagerRow model={model} />}
      {secret && touched && errors.secret && (
        <FormRow label="">
          <ErrorLine>{t(errors.secret)}</ErrorLine>
        </FormRow>
      )}
      {!secret && <PasswordRow model={model} />}
      <CredentialAgeRows
        saved={credential}
        certificate={hasKey ? form.certPublicKey : ""}
        reminder={form.reminder}
        reminderDate={form.reminderDate}
        onReminder={(value) => set("reminder", value)}
        onReminderDate={(value) => set("reminderDate", value)}
      />
    </SectionCard>
  );
}

/** A new private key: made here, typed, or read from a file. */
function PrivateKeyRows({ model }: Part) {
  const { t } = useTranslation();
  const id = useId();
  const keyFile = useRef<HTMLInputElement>(null);
  const { form, stored, errors, touched, set, setTyped, keptHint } = model;
  return (
    <>
      <FormRow label={t("credentials.makeKey")}>
        <div className="flex gap-2">
          <div className="flex-1">
            <Choice
              label={t("credentials.keyKind")}
              value={model.kind}
              onChange={(value) => model.setKind(value as SshKeyKind)}
              options={KEY_KINDS}
            />
          </div>
          <Button busy={model.making} onClick={() => void model.makeKey()}>
            {t("credentials.makeKeyButton")}
          </Button>
        </div>
      </FormRow>
      <FormRow
        label={t("hosts.sshPrivateKey")}
        htmlFor={id}
        hint={keptHint(stored.hasKey)}
        error={touched && errors.secret ? t(errors.secret) : undefined}
      >
        <Textarea
          id={id}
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
        hint={keptHint(stored.hasKeyPassword)}
      >
        <PasswordInput
          aria-label={t("hosts.keyPassphraseOptional")}
          value={form.passphrase}
          onGenerate={(value) => {
            setTyped("passphrase", value);
          }}
          onChange={(event) => {
            setTyped("passphrase", event.target.value);
          }}
        />
      </FormRow>
    </>
  );
}

function PublicKeyRow({ model }: Part) {
  const { t } = useTranslation();
  const { form, set } = model;
  return (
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
          <Button size="sm" onClick={() => void model.fillPublicKey()}>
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
  );
}

function CertificateRow({ model }: Part) {
  const { t } = useTranslation();
  const certFile = useRef<HTMLInputElement>(null);
  const { form, set } = model;
  return (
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
  );
}

export function KeySection({ model }: Part) {
  const { t } = useTranslation();
  const { form, secret, patch } = model;
  return (
    <SectionCard title={t("hosts.sshPrivateKey")}>
      {!secret && <PrivateKeyRows model={model} />}
      <PublicKeyRow model={model} />
      <CertificateRow model={model} />
      <PluginComponent
        id="credentials.keyGenerator"
        passphrase={form.passphrase}
        onGenerated={(pair: { privateKey: string; publicKey: string }) => {
          patch({ key: pair.privateKey, publicKey: pair.publicKey });
        }}
      />
    </SectionCard>
  );
}
