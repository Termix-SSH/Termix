export type SignerKind = "vault" | "openbao" | "step-ca";

export const SIGNER_KINDS: SignerKind[] = ["vault", "openbao", "step-ca"];

/** A certificate profile as GET /profiles returns it. */
export interface CertificateProfile {
  id: number;
  name: string;
  provider: SignerKind;
  vaultAddr: string;
  vaultNamespace: string | null;
  oidcMount: string | null;
  oidcRole: string | null;
  sshMount: string | null;
  sshRole: string;
  validPrincipals: string | null;
  keyType: string | null;
  fingerprint: string | null;
  provisioner: string | null;
  requireUsernamePrincipal: boolean;
  shared: boolean;
  owned: boolean;
}

/** Sent when a profile is added, changed or removed, for open pickers. */
export const PROFILES_CHANGED_EVENT = "termix:certificate-profiles-changed";

/** The Credentials sub page's slot contribution. */
export const PROFILES_PAGE_ID = "vault.profiles";

export function errorMessage(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { error?: unknown } } })
    ?.response?.data;
  return typeof data?.error === "string" ? data.error : fallback;
}
