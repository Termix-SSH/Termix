import type { SignerKind } from "./types";

export type Form = {
  name: string;
  provider: SignerKind;
  vaultAddr: string;
  vaultNamespace: string;
  oidcMount: string;
  oidcRole: string;
  sshMount: string;
  sshRole: string;
  validPrincipals: string;
  keyType: string;
  fingerprint: string;
  provisioner: string;
  requireUsernamePrincipal: boolean;
  shared: boolean;
};

/** The body POST and PUT /profiles take; a step-ca one has no signer roles. */
export function profilePayload(form: Form, canShare: boolean) {
  const stepCa = form.provider === "step-ca";
  const signer = (value: string) => (stepCa ? null : blank(value));
  return {
    name: form.name.trim(),
    provider: form.provider,
    vaultAddr: form.vaultAddr.trim(),
    vaultNamespace: signer(form.vaultNamespace),
    oidcMount: signer(form.oidcMount),
    oidcRole: signer(form.oidcRole),
    sshMount: signer(form.sshMount),
    sshRole: stepCa ? "" : form.sshRole.trim(),
    validPrincipals: signer(form.validPrincipals),
    keyType: signer(form.keyType),
    fingerprint: stepCa ? blank(form.fingerprint) : null,
    provisioner: stepCa ? blank(form.provisioner) : null,
    requireUsernamePrincipal: form.requireUsernamePrincipal,
    ...(canShare ? { shared: form.shared } : {}),
  };
}

const blank = (value: string) => value.trim() || null;
