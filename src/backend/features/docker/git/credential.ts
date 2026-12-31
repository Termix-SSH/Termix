// The saved credential a Git stack uses: a password one is an HTTPS token, a
// key one is an SSH key. Its secret is read, so the user must be allowed to
// see it, not just connect with it.
import {
  canRevealCredential,
  findUsableCredential,
} from "../../../hosts/usable-credential.js";
import { GitError, type GitAuth } from "./host-git.js";
import { GitInputError, type RepoUrl } from "./urls.js";

export async function gitAuthFor(
  credentialId: number | null,
  userId: string,
  repo: RepoUrl,
): Promise<GitAuth | null> {
  if (credentialId === null) return null;
  const credential = (await canRevealCredential(credentialId, userId))
    ? await findUsableCredential(credentialId, userId)
    : null;
  if (!credential) {
    throw new GitError(
      "You can't use this stack's credential, pick one of yours",
      "GIT_CREDENTIAL",
      403,
    );
  }

  const key = credential.privateKey || credential.key;
  if (repo.protocol === "ssh") {
    if (!key) {
      throw new GitInputError("Pick an SSH key credential for an SSH URL");
    }
    return {
      kind: "key",
      key,
      passphrase: credential.keyPassword ?? "",
    };
  }
  if (!credential.password) {
    throw new GitInputError("Pick a password or token credential for https");
  }
  return {
    kind: "token",
    username: credential.username || "git",
    token: credential.password,
  };
}
