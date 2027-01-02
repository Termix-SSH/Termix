import type { Credential } from "@/types/ui-types";
import { shellQuote } from "@/types/shell-quote";

export type CredentialKind = "password" | "key" | "certificate" | "ask";

/** What a credential logs in with, for the Kind column. */
export function kindOf(credential: Credential): CredentialKind {
  if (credential.type !== "key") {
    return credential.hasPassword === false ? "ask" : "password";
  }
  return credential.certPublicKey ? "certificate" : "key";
}

/** Shell command that adds a public key to ~/.ssh/authorized_keys. */
export function deployKeyCommand(publicKey: string): string {
  // Single quotes so a key comment can't run anything when pasted.
  const quoted = shellQuote(publicKey.trim());
  return `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo ${quoted} >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`;
}

/** Matches name, user, kind, folder, description and tags. */
export function filterCredentials(
  list: Credential[],
  query: string,
): Credential[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return list;
  return list.filter((item) =>
    [
      item.name,
      item.username,
      kindOf(item),
      item.folder,
      item.description,
      ...(Array.isArray(item.tags) ? item.tags : []),
    ].some(
      (value) =>
        typeof value === "string" && value.toLocaleLowerCase().includes(needle),
    ),
  );
}
