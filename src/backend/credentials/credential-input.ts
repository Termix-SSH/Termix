/** What a request may put into a saved credential. */
import {
  parseKeyForStorage,
  unreadableKeyMessage,
} from "../hosts/stored-ssh-key.js";
import { isReminder } from "../../types/credential-health.js";
import { isNonEmptyString } from "../utils/values.js";

type Body = Record<string, unknown>;

/** A request that can't be saved. The message goes to the caller. */
export class CredentialInputError extends Error {}

/** A text field as sent: undefined when left out, null when emptied. */
export function sentText(
  body: Body,
  field: string,
  keepSpaces = false,
): string | null | undefined {
  const value = body[field];
  if (value === undefined || value === null) return value;
  if (typeof value !== "string") {
    throw new CredentialInputError(`${field} must be text`);
  }
  return (keepSpaces ? value : value.trim()) || null;
}

export function sentName(body: Body): string {
  if (!isNonEmptyString(body.name)) {
    throw new CredentialInputError("Name is required");
  }
  return body.name.trim();
}

export function sentTags(body: Body): string {
  return Array.isArray(body.tags)
    ? body.tags.join(",")
    : (sentText(body, "tags") ?? "");
}

export function sentReminder(body: Body): string | null {
  const reminder = body.secretReminder || null;
  if (reminder !== null && !isReminder(reminder)) {
    throw new CredentialInputError("Invalid reminder");
  }
  return reminder;
}

/** Without a password, Termix asks for one when connecting. */
export function checkLogin(login: {
  authType?: unknown;
  username?: unknown;
  password?: unknown;
  key?: unknown;
}): void {
  if (login.authType === "key" && !login.key) {
    throw new CredentialInputError(
      "SSH key is required for key authentication",
    );
  }
  if (
    login.authType === "password" &&
    !login.password &&
    !isNonEmptyString(login.username)
  ) {
    throw new CredentialInputError("A user name or a password is required");
  }
}

/**
 * The columns that hold a private key. `publicKey` is the line to keep for a
 * key that sits in a secret manager and can't be read here.
 */
export function keyColumns(
  key: string,
  keyPassword: string | null | undefined,
  publicKey: string | null | undefined,
) {
  const info = parseKeyForStorage(key, keyPassword);
  if (!info.success) {
    throw new CredentialInputError(unreadableKeyMessage(info.error));
  }
  return {
    key,
    privateKey: info.privateKey,
    publicKey: (info.reference ? publicKey : info.publicKey) || null,
    detectedKeyType: info.keyType || null,
  };
}

export const NO_KEY_COLUMNS = {
  key: null,
  privateKey: null,
  publicKey: null,
  detectedKeyType: null,
};
