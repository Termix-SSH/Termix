/** The new login someone typed, pasted or asked Termix to make. */
import { isSecretReference } from "../../hosts/external-secrets.js";
import { isSecretManagerReference } from "../../../types/secret-reference.js";
import { parseKeyForStorage } from "../../hosts/stored-ssh-key.js";
import { generateSshKeyPair } from "../../plugins/sdk/ssh-keys.js";
import { loginOf } from "./logins.js";
import type { Login } from "./types.js";

export type NewLoginProblem = "password" | "key";

const isReference = (value: string) =>
  isSecretReference(value) || isSecretManagerReference(value);

/** A line break would end the password half way on the host. */
const hasControls = (value: string) =>
  [...value].some((char) => char < " " || char === "\u007f");

/** The login in a request body, or which part of it can't be used. */
export function newLoginFrom(
  body: Record<string, unknown>,
  name: string,
): Login | NewLoginProblem {
  if (body.kind === "password") {
    const { password } = body;
    const usable =
      typeof password === "string" &&
      password.length > 0 &&
      password.length <= 512 &&
      !hasControls(password) &&
      !isReference(password);
    return usable ? loginOf({ password }) : "password";
  }
  if (body.generate === true) {
    const comment = `termix ${name}`.replace(/[^\x20-\x7e]/g, "").slice(0, 100);
    return loginOf({
      key: generateSshKeyPair("ssh-ed25519", { comment }).privateKey,
    });
  }
  const { privateKey } = body;
  if (
    typeof privateKey !== "string" ||
    !privateKey.trim() ||
    privateKey.length > 65536 ||
    isReference(privateKey.trim())
  ) {
    return "key";
  }
  const keyPassword =
    typeof body.keyPassword === "string" && body.keyPassword.length <= 1024
      ? body.keyPassword || null
      : null;
  const parsed = parseKeyForStorage(privateKey, keyPassword);
  if (!parsed.success || parsed.reference) return "key";
  const login = loginOf({ key: parsed.privateKey, keyPassword });
  return login.publicKey ? login : "key";
}
