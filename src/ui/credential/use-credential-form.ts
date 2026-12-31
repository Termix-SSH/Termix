import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  derivePublicKey,
  generateSshKey,
  getCredentialDetails,
  type SshKeyKind,
} from "@/api/credentials-api";
import { isSecretManagerReference } from "@/types/secret-reference";
import { usePluginComponent } from "@/plugin-host/component-registry";
import type { Credential } from "@/types/ui-types";
import { storedFor } from "./credential-edit-shape";
import {
  credentialFormErrors,
  credentialToForm,
  type CredentialForm as FormValues,
} from "./credential-form-data";

export type CredentialFormModel = ReturnType<typeof useCredentialForm>;

/** The values of the credential form and what changes them. */
export function useCredentialForm(
  credential: Credential | null,
  onDirtyChange?: (dirty: boolean) => void,
) {
  const { t } = useTranslation();
  const [form, setForm] = useState<FormValues>(() =>
    credentialToForm(credential),
  );
  const [stored, setStored] = useState(() => storedFor(credential));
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

  /** Several fields at once, or one that is no change to save. */
  const patch = (part: Partial<FormValues>) => {
    setForm((prev) => ({ ...prev, ...part }));
    if (!("tagInput" in part)) onDirtyChange?.(true);
  };

  /** A typed secret replaces the saved one. */
  const setTyped = (key: "password" | "passphrase", value: string) => {
    setForm((prev) => ({ ...prev, [key]: value, [`${key}Changed`]: true }));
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

  const pickSecretManager = (on: boolean) => {
    setSecretPicked(on);
    onDirtyChange?.(true);
  };
  const useSecretFor = (use: "password" | "key") => {
    setSecretUse(use);
    onDirtyChange?.(true);
  };

  return {
    form,
    values,
    stored,
    kept,
    errors,
    hasErrors,
    isNew,
    touched,
    setTouched,
    set,
    patch,
    setTyped,
    showPassword,
    kind,
    setKind,
    making,
    makeKey,
    fillPublicKey,
    secret,
    secretManagerReady,
    secretUse,
    referencePassword,
    pickSecretManager,
    useSecretFor,
    /** Under a field whose saved secret stays when it is left empty. */
    keptHint: (has: boolean) =>
      !isNew && has ? t("credentials.savedLeaveEmpty") : undefined,
  };
}
