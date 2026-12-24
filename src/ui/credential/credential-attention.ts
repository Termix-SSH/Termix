import {
  certificateFacts,
  keyWarnings,
  reminderDue,
  type CredentialHealth,
  type CredentialWarning,
} from "@/types/credential-health";
import type { Credential } from "@/types/ui-types";

export interface Attention {
  id: CredentialWarning | "due" | "expired";
  tone: "warn" | "bad";
  labelKey: string;
  hintKey: string;
  /** For the reused password hint. */
  count?: number;
}

const TEXT: Record<Attention["id"], Omit<Attention, "id" | "count">> = {
  dsa: {
    tone: "bad",
    labelKey: "credentialChecks.dsa",
    hintKey: "credentialChecks.dsaHint",
  },
  "weak-rsa": {
    tone: "bad",
    labelKey: "credentialChecks.weakRsa",
    hintKey: "credentialChecks.weakRsaHint",
  },
  "sha1-cert": {
    tone: "bad",
    labelKey: "credentialChecks.sha1Cert",
    hintKey: "credentialChecks.sha1CertHint",
  },
  expired: {
    tone: "bad",
    labelKey: "credentialChecks.expired",
    hintKey: "credentialChecks.expiredHint",
  },
  reused: {
    tone: "warn",
    labelKey: "credentialChecks.reused",
    hintKey: "credentialChecks.reusedHint",
  },
  due: {
    tone: "warn",
    labelKey: "credentialChecks.due",
    hintKey: "credentialChecks.dueHint",
  },
};

/** A certificate login shows its own end date in place of an age. */
export function certificateOf(credential: Credential) {
  return credential.type === "key"
    ? certificateFacts(credential.certPublicKey)
    : null;
}

/**
 * Everything wrong with a credential. Key strength is read here from the
 * public half; reuse comes from the server, which only looks at the signed in
 * user's own credentials.
 */
export function attentionOf(
  credential: Credential,
  health: CredentialHealth,
  now = new Date(),
): Attention[] {
  const found = health[credential.id];
  const ids = new Set<Attention["id"]>(found?.warnings);
  if (credential.type === "key") {
    for (const warning of keyWarnings(
      credential.publicKey,
      credential.certPublicKey,
    )) {
      ids.add(warning);
    }
  }
  const certificate = certificateOf(credential);
  if (certificate) {
    if (certificate.endsAt && certificate.endsAt <= now) ids.add("expired");
  } else if (!credential.isShared && reminderDue(credential, now)) {
    ids.add("due");
  }
  return [...ids].map((id) => ({ id, ...TEXT[id], count: found?.reusedOn }));
}
