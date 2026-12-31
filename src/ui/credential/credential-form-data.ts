import { REMINDER_DAYS } from "@/types/credential-health";
import type { Credential } from "@/types/ui-types";

/** What the credential form holds. Saved secrets stay on the server. */
export interface CredentialForm {
  name: string;
  username: string;
  folder: string;
  description: string;
  tags: string[];
  tagInput: string;
  /** Typed in this form; empty keeps the saved one. */
  password: string;
  passwordChanged: boolean;
  /** A new private key; empty keeps the saved one. */
  key: string;
  passphrase: string;
  passphraseChanged: boolean;
  publicKey: string;
  certPublicKey: string;
  localOnly: boolean;
  /** "none", a number of days, or "date" with the day in reminderDate. */
  reminder: string;
  reminderDate: string;
}

/** What is already stored for a saved credential. */
export interface StoredSecrets {
  hasPassword: boolean;
  hasKey: boolean;
  hasKeyPassword: boolean;
  /** The saved key, when it is a secret manager reference. */
  keyReference?: string;
}

export const NO_SECRETS: StoredSecrets = {
  hasPassword: false,
  hasKey: false,
  hasKeyPassword: false,
};

export function emptyCredentialForm(): CredentialForm {
  return {
    name: "",
    username: "",
    folder: "",
    description: "",
    tags: [],
    tagInput: "",
    password: "",
    passwordChanged: false,
    key: "",
    passphrase: "",
    passphraseChanged: false,
    publicKey: "",
    certPublicKey: "",
    localOnly: false,
    reminder: "none",
    reminderDate: "",
  };
}

function reminderFields(value: string | null | undefined) {
  if (!value) return { reminder: "none", reminderDate: "" };
  return (REMINDER_DAYS as readonly string[]).includes(value)
    ? { reminder: value, reminderDate: "" }
    : { reminder: "date", reminderDate: value };
}

export function credentialToForm(
  credential: Credential | null,
): CredentialForm {
  if (!credential) return emptyCredentialForm();
  return {
    ...emptyCredentialForm(),
    password: credential.secretRefs?.password ?? "",
    key: credential.secretRefs?.key ?? "",
    passphrase: credential.secretRefs?.keyPassword ?? "",
    name: credential.name ?? "",
    username: credential.username ?? "",
    folder: credential.folder ?? "",
    description: credential.description ?? "",
    tags: credential.tags ?? [],
    publicKey: credential.publicKey ?? "",
    certPublicKey: credential.certPublicKey ?? "",
    ...reminderFields(credential.secretReminder),
  };
}

/** Saved like this it holds no secret, so connecting asks for the password. */
export function asksForPassword(
  form: CredentialForm,
  stored: StoredSecrets,
): boolean {
  if (form.key.trim() || stored.hasKey) return false;
  if (form.passwordChanged) return !form.password;
  return !stored.hasPassword && !form.password;
}

/** Problems that stop a save, as translation keys. */
export function credentialFormErrors(
  form: CredentialForm,
  stored: StoredSecrets,
): { name?: string; secret?: string } {
  const errors: { name?: string; secret?: string } = {};
  if (!form.name.trim()) errors.name = "hosts.credentialNameRequired";
  if (asksForPassword(form, stored) && !form.username.trim()) {
    errors.secret = "hosts.credentialAuthRequired";
  }
  return errors;
}

/**
 * The body for create or update. A secret left alone is not sent, so the
 * server keeps what it has without the browser ever holding it.
 */
export function credentialPayload(
  form: CredentialForm,
  stored: StoredSecrets,
  isNew: boolean,
): Record<string, unknown> {
  // A saved reference left as it was counts as an untouched key.
  const typed = form.key.trim();
  const newKey = typed === stored.keyReference ? "" : typed;
  const hasKey = !!newKey || stored.hasKey;
  const data: Record<string, unknown> = {
    name: form.name.trim(),
    username: form.username.trim(),
    folder: form.folder || null,
    description: form.description || null,
    tags: form.tags,
    authType: hasKey ? "key" : "password",
    publicKey: hasKey ? form.publicKey.trim() || null : null,
    certPublicKey: hasKey ? form.certPublicKey.trim() || null : null,
    secretReminder:
      form.reminder === "date"
        ? form.reminderDate || null
        : form.reminder === "none"
          ? null
          : form.reminder,
  };
  if (form.passwordChanged || isNew) data.password = form.password || null;
  if (newKey) data.key = newKey;
  else if (!hasKey) data.key = null;
  if (form.passphraseChanged || isNew || newKey) {
    data.keyPassword = hasKey ? form.passphrase || null : null;
  }
  if (isNew && form.localOnly) data.localOnly = true;
  return data;
}
