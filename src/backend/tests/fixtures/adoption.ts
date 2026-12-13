import { adoptionClaimBytes } from "../../plugins/lifecycle.js";
import { envelopeFor, type TestOnlineKey } from "./trust-chain.js";
import type { KeyCertificate } from "../../plugins/trust-chain.js";

export interface ClaimFields {
  registry: string;
  repo: string;
  developer: string;
}

/** An adoptedBy block the way sync writes it into the official index. */
export function signedAdoption(
  id: string,
  claim: ClaimFields,
  online: TestOnlineKey,
  cert: KeyCertificate,
  signedFor: ClaimFields & { id?: string } = claim,
) {
  const envelope = envelopeFor(
    adoptionClaimBytes(signedFor.id ?? id, signedFor),
    online,
    cert,
  );
  return {
    ...claim,
    signatures: [{ keyId: envelope.keyId, sig: envelope.sig }],
  };
}
