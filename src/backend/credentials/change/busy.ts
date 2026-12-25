/** Keeps a credential as it is while its login is changed on hosts. */
import type { Response } from "express";
import { createCurrentCredentialChangeRepository } from "../../database/repositories/factory.js";

const LOGIN_FIELDS = [
  "username",
  "authType",
  "password",
  "key",
  "keyPassword",
  "certPublicKey",
];

/** Whether saving these fields would give the credential another login. */
export function changesLogin(
  saved: object,
  update: Record<string, unknown>,
): boolean {
  const now = saved as Record<string, unknown>;
  return LOGIN_FIELDS.some(
    (field) =>
      update[field] !== undefined &&
      (update[field] || null) !== (now[field] || null),
  );
}

/** True when a change still needs the credential. The answer is sent then. */
export async function refusedWhileChanging(
  credentialId: number,
  res: Response,
): Promise<boolean> {
  const open =
    await createCurrentCredentialChangeRepository().findOpenFor(credentialId);
  if (!open) return false;
  res.status(409).json({
    error:
      "This login is being changed on hosts. Finish that first, then try again.",
    code: "LOGIN_CHANGING",
  });
  return true;
}
