/** A source as GET / returns it. The token never comes back. */
export interface SecretSource {
  id: string;
  name: string;
  kind: string;
  baseUrl: string;
  shared: boolean;
  owned: boolean;
}

/** One row of GET /:id/items. */
export interface PickItem {
  id: string;
  name: string;
  type: "folder" | "item";
  folder: string | null;
  path: string;
  reference: string | null;
  username: string | null;
  password: string | null;
}

export interface PickField {
  name: string;
  reference: string;
}

export interface ReferenceTestResult {
  ok: boolean;
  status: string;
  source?: string;
  error?: string;
}

export interface VaultSession {
  unlocked: boolean;
  email: string | null;
  expiresAt: number | null;
}

export interface KindField {
  /** The name the server reads in a credential with several parts. */
  key: string;
  labelKey: string;
  secret: boolean;
  optional?: boolean;
  placeholder?: string;
  /** Picked as a file, and how its content is sent. */
  file?: "text" | "base64";
  /** Few people need it, so it sits under Advanced. */
  advanced?: boolean;
}

export interface KindSpec {
  kind: string;
  urlLabelKey: string;
  defaultUrl: string;
  urlPlaceholder: string;
  /** The reference syntax shown under the form. */
  example: string;
  fields: KindField[];
}

export const KIND_SPECS: KindSpec[] = [
  {
    kind: "onepassword-connect",
    urlLabelKey: "urlLabel",
    defaultUrl: "",
    urlPlaceholder: "https://connect.internal:8080",
    example: "op://vault/item/field",
    fields: [{ key: "token", labelKey: "tokenLabel", secret: true }],
  },
  {
    kind: "bitwarden-vault",
    urlLabelKey: "serverUrlLabel",
    defaultUrl: "https://vault.bitwarden.com",
    urlPlaceholder: "https://vault.example.com",
    example: "bw://item name/password",
    fields: [
      {
        key: "sessionHours",
        labelKey: "fields.sessionHours",
        secret: false,
        optional: true,
        placeholder: "8",
      },
      {
        key: "ssoIdentifier",
        labelKey: "fields.ssoIdentifier",
        secret: false,
        optional: true,
      },
    ],
  },
  {
    kind: "bitwarden-sm",
    urlLabelKey: "serverUrlLabel",
    defaultUrl: "https://vault.bitwarden.com",
    urlPlaceholder: "https://vault.bitwarden.com",
    example: "bws://secret-id",
    fields: [{ key: "token", labelKey: "fields.accessToken", secret: true }],
  },
  {
    kind: "bitwarden-cli",
    urlLabelKey: "bwServeUrlLabel",
    defaultUrl: "http://localhost:8087",
    urlPlaceholder: "http://localhost:8087",
    example: "bw://item name/password",
    fields: [],
  },
  {
    kind: "hashicorp-vault",
    urlLabelKey: "serverUrlLabel",
    defaultUrl: "",
    urlPlaceholder: "https://vault.internal:8200",
    example: "vault://secret/path/to/secret#key",
    fields: [
      {
        key: "token",
        labelKey: "fields.vaultToken",
        secret: true,
        optional: true,
      },
      {
        key: "roleId",
        labelKey: "fields.roleId",
        secret: false,
        optional: true,
      },
      {
        key: "secretId",
        labelKey: "fields.secretId",
        secret: true,
        optional: true,
      },
      {
        key: "namespace",
        labelKey: "fields.namespace",
        secret: false,
        optional: true,
      },
    ],
  },
  {
    kind: "infisical",
    urlLabelKey: "serverUrlLabel",
    defaultUrl: "https://app.infisical.com",
    urlPlaceholder: "https://app.infisical.com",
    example: "infisical://project-id/prod/folder/SECRET_NAME",
    fields: [
      { key: "clientId", labelKey: "fields.clientId", secret: false },
      { key: "clientSecret", labelKey: "fields.clientSecret", secret: true },
    ],
  },
  {
    kind: "keepass",
    urlLabelKey: "kdbxUrlLabel",
    defaultUrl: "",
    urlPlaceholder:
      "https://cloud.example.com/remote.php/dav/files/me/Passwords.kdbx",
    example: "kdbx://Servers/web-1#Password",
    fields: [
      {
        key: "masterPassword",
        labelKey: "fields.masterPassword",
        secret: true,
      },
      {
        key: "keyFile",
        labelKey: "fields.keyFile",
        secret: true,
        optional: true,
        file: "base64",
      },
      {
        key: "httpUsername",
        labelKey: "fields.httpUsername",
        secret: false,
        optional: true,
      },
      {
        key: "httpPassword",
        labelKey: "fields.httpPassword",
        secret: true,
        optional: true,
      },
    ],
  },
  {
    kind: "aws-secrets-manager",
    urlLabelKey: "awsEndpointLabel",
    defaultUrl: "https://secretsmanager.us-east-1.amazonaws.com",
    urlPlaceholder: "https://secretsmanager.eu-west-1.amazonaws.com",
    example: "aws-sm://prod/db#password",
    fields: [
      { key: "accessKeyId", labelKey: "fields.accessKeyId", secret: false },
      {
        key: "secretAccessKey",
        labelKey: "fields.secretAccessKey",
        secret: true,
      },
      {
        key: "sessionToken",
        labelKey: "fields.sessionToken",
        secret: true,
        optional: true,
        advanced: true,
      },
      {
        key: "region",
        labelKey: "fields.region",
        secret: false,
        optional: true,
        advanced: true,
        placeholder: "us-east-1",
      },
    ],
  },
  {
    kind: "azure-key-vault",
    urlLabelKey: "vaultUrlLabel",
    defaultUrl: "",
    urlPlaceholder: "https://my-vault.vault.azure.net",
    example: "azkv://db-password",
    fields: [
      { key: "tenantId", labelKey: "fields.tenantId", secret: false },
      { key: "clientId", labelKey: "fields.clientId", secret: false },
      { key: "clientSecret", labelKey: "fields.clientSecret", secret: true },
    ],
  },
  {
    kind: "gcp-secret-manager",
    urlLabelKey: "serverUrlLabel",
    defaultUrl: "https://secretmanager.googleapis.com",
    urlPlaceholder: "https://secretmanager.googleapis.com",
    example: "gcpsm://my-project/db-password",
    fields: [
      {
        key: "serviceAccountJson",
        labelKey: "fields.serviceAccountJson",
        secret: true,
        file: "text",
      },
    ],
  },
];

export const specFor = (kind: string): KindSpec | undefined =>
  KIND_SPECS.find((spec) => spec.kind === kind);

/** Kinds each person unlocks with their own account. */
export const isPerUserKind = (kind: string): boolean =>
  kind === "bitwarden-vault";

/**
 * The credential the server stores: the value itself for a kind with one
 * field, JSON for one with several. Empty when nothing was typed, which keeps
 * the saved one on an edit.
 */
export function serializeCredential(
  spec: KindSpec,
  values: Record<string, string>,
): string {
  const filled = spec.fields
    .map((field) => [field.key, values[field.key]?.trim() ?? ""])
    .filter(([, value]) => value);
  if (spec.fields.length <= 1) return filled[0]?.[1] ?? "";
  return filled.length > 0 ? JSON.stringify(Object.fromEntries(filled)) : "";
}

/** Whether the typed values are a whole login, as a save replaces all of it. */
export function credentialComplete(
  spec: KindSpec,
  values: Record<string, string>,
): boolean {
  if (spec.kind === "hashicorp-vault") {
    return !!(
      values.token?.trim() ||
      (values.roleId?.trim() && values.secretId?.trim())
    );
  }
  // Some files open with a key file alone.
  if (spec.kind === "keepass" && values.keyFile) return true;
  return spec.fields.every(
    (field) => field.optional || !!values[field.key]?.trim(),
  );
}

/** A typed path like secret/termix in the form the items route takes. */
export const toPickPath = (typed: string): string =>
  typed
    .split("/")
    .filter((part) => part.trim())
    .map((part) => encodeURIComponent(part.trim()))
    .join("/");

export const SOURCES_PAGE_ID = "secret-sources.sources";
export const UNLOCK_TAB_ID = "vault-unlock";
export const SOURCES_CHANGED_EVENT = "termix:secret-sources-changed";

type ApiError = {
  response?: {
    data?: {
      error?: unknown;
      locked?: unknown;
      denied?: unknown;
      twoFactor?: unknown;
    };
  };
};

export const errorData = (error: unknown) =>
  (error as ApiError)?.response?.data ?? {};

export function errorMessage(error: unknown, fallback: string): string {
  const message = errorData(error).error;
  return typeof message === "string" ? message : fallback;
}
