import type { TFunction } from "i18next";
import type { EditShape } from "@/edit-conflict/merge";
import type { ValueText } from "@/edit-conflict/EditConflictView";
import { isSecretManagerReference } from "@/types/secret-reference";
import type { Credential } from "@/types/ui-types";
import {
  credentialToForm,
  NO_SECRETS,
  type CredentialForm,
  type StoredSecrets,
} from "./credential-form-data";

/** What an edit of a credential changes. */
export interface CredentialEdit {
  form: CredentialForm;
  stored: StoredSecrets;
}

/** What a saved credential has on the server, from its list row. */
export function storedFor(credential: Credential | null): StoredSecrets {
  if (!credential) return NO_SECRETS;
  return {
    // An older server does not say, so go by the kind.
    hasPassword: credential.hasPassword ?? credential.type === "password",
    hasKey: credential.type === "key",
    hasKeyPassword: credential.hasKeyPassword ?? credential.type === "key",
    keyReference: credential.secretRefs?.key,
  };
}

export function credentialEditOf(
  credential: Credential | null,
): CredentialEdit {
  return { form: credentialToForm(credential), stored: storedFor(credential) };
}

/** Each part with its label in the form. */
export const CREDENTIAL_LABELS: Record<string, string> = {
  name: "hosts.friendlyNameLabel",
  username: "hosts.username",
  password: "hosts.password",
  key: "hosts.sshPrivateKey",
  certPublicKey: "credentials.caCertificate",
  folder: "hosts.folder",
  description: "hosts.descriptionLabel",
  tags: "hosts.tags",
  reminder: "credentialChecks.reminder",
};

type Field = keyof CredentialForm;

/** Fields that only make sense together. */
const UNITS: Record<string, Field[]> = {
  password: ["password", "passwordChanged"],
  key: ["key", "passphrase", "passphraseChanged", "publicKey"],
  reminder: ["reminder", "reminderDate"],
};

/** Saved columns whose value the form never gets. */
const HIDDEN_COLUMNS: Record<string, string> = {
  password: "password",
  key: "key",
  privateKey: "key",
  keyPassword: "key",
};

export const credentialEditShape: EditShape<CredentialEdit> = {
  parts: () => Object.keys(CREDENTIAL_LABELS),
  read: ({ form, stored }, part) => {
    // A saved password shown in the form is still the saved one.
    if (part === "password")
      return form.passwordChanged || isSecretManagerReference(form.password)
        ? form.password
        : "";
    if (part === "key")
      return [
        form.key,
        form.passphraseChanged ? form.passphrase : "",
        form.publicKey,
        stored.hasKey,
      ];
    if (part === "reminder") return [form.reminder, form.reminderDate];
    return form[part as Field];
  },
  take: (into, from, part) => {
    const fields = UNITS[part] ?? [part as Field];
    const form = {
      ...into.form,
      ...Object.fromEntries(fields.map((field) => [field, from.form[field]])),
    };
    if (part === "password") {
      const { hasPassword } = from.stored;
      return { form, stored: { ...into.stored, hasPassword } };
    }
    if (part === "key") {
      const { hasPassword } = into.stored;
      return { form, stored: { ...from.stored, hasPassword } };
    }
    return { ...into, form };
  },
  hiddenPart: (field) => HIDDEN_COLUMNS[field] ?? null,
};

/** What a part is set to. Null for a secret, which is never shown. */
export function credentialPartText(
  t: TFunction,
  { form }: CredentialEdit,
  part: string,
): ValueText {
  if (part === "password" || part === "key") return null;
  if (part === "reminder") {
    if (form.reminder === "none") return t("credentialChecks.reminderNone");
    return form.reminder === "date"
      ? form.reminderDate
      : t("credentialChecks.reminderDays", { count: Number(form.reminder) });
  }
  if (part === "tags") return form.tags.join(", ");
  return String(form[part as Field] ?? "");
}
