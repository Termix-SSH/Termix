/**
 * Reading and checking PEM certificates with node's own X509 parser, so none
 * of this needs the openssl binary.
 */

import { X509Certificate, createPrivateKey } from "crypto";
import { isIP } from "net";

export interface TlsCertificateInfo {
  subject: string;
  issuer: string;
  names: string[];
  notBefore: string;
  notAfter: string;
  selfSigned: boolean;
  fingerprint: string;
}

export class TlsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TlsValidationError";
  }
}

const PEM_CERT =
  /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/** The leaf is the first certificate in a full chain. */
function splitPemChain(pem: string): string[] {
  return pem.match(PEM_CERT) ?? [];
}

/** The short lowercase form of an IPv6 address. Anything else stays. */
export function plainAddress(address: string): string {
  return isIP(address) === 6
    ? new URL(`http://[${address.replace(/%.*$/, "")}]`).hostname.slice(1, -1)
    : address;
}

function parseNames(subjectAltName: string | undefined): string[] {
  if (!subjectAltName) return [];
  return subjectAltName
    .split(",")
    .map((entry) => entry.trim())
    .map((entry) => {
      const match = /^(DNS|IP Address):(.+)$/.exec(entry);
      return match ? plainAddress(match[2].trim()) : null;
    })
    .filter((name): name is string => !!name);
}

function isSelfSigned(cert: X509Certificate): boolean {
  if (cert.subject !== cert.issuer) return false;
  try {
    return cert.checkIssued(cert) && cert.verify(cert.publicKey);
  } catch {
    return false;
  }
}

function isIssuer(issuer: X509Certificate, cert: X509Certificate): boolean {
  try {
    return cert.checkIssued(issuer) && cert.verify(issuer.publicKey);
  } catch {
    return false;
  }
}

function describeCertificate(cert: X509Certificate): TlsCertificateInfo {
  return {
    subject: cert.subject.replace(/\n/g, ", "),
    issuer: cert.issuer.replace(/\n/g, ", "),
    names: parseNames(cert.subjectAltName),
    notBefore: new Date(cert.validFrom).toISOString(),
    notAfter: new Date(cert.validTo).toISOString(),
    selfSigned: isSelfSigned(cert),
    fingerprint: cert.fingerprint256,
  };
}

/** Parses the leaf of a PEM chain. Null when there is nothing readable. */
export function readCertificateInfo(pem: string): TlsCertificateInfo | null {
  const [leaf] = splitPemChain(pem);
  if (!leaf) return null;
  try {
    return describeCertificate(new X509Certificate(leaf));
  } catch {
    return null;
  }
}

/**
 * Throws TlsValidationError unless the chain parses, the leaf is still valid
 * and the key belongs to it. Returns the leaf's details.
 */
export function validateCertificatePair(
  certificatePem: string,
  privateKeyPem: string,
  now: Date = new Date(),
): TlsCertificateInfo {
  if (typeof certificatePem !== "string" || typeof privateKeyPem !== "string") {
    throw new TlsValidationError(
      "A PEM certificate and private key are required",
    );
  }

  const chain = splitPemChain(certificatePem);
  if (chain.length === 0) {
    throw new TlsValidationError("The certificate is not PEM data");
  }

  let leaf: X509Certificate;
  let others: X509Certificate[];
  try {
    [leaf, ...others] = chain.map((pem) => new X509Certificate(pem));
  } catch {
    throw new TlsValidationError("The certificate could not be parsed");
  }

  let key: ReturnType<typeof createPrivateKey>;
  try {
    key = createPrivateKey(privateKeyPem);
  } catch {
    throw new TlsValidationError("The private key could not be parsed");
  }

  if (!leaf.checkPrivateKey(key)) {
    if (others.some((cert) => cert.checkPrivateKey(key))) {
      throw new TlsValidationError(
        "The server's own certificate has to come first in the file, then the ones that signed it",
      );
    }
    throw new TlsValidationError(
      "The certificate and private key do not match",
    );
  }

  if (new Date(leaf.validTo).getTime() <= now.getTime()) {
    throw new TlsValidationError("The certificate has expired");
  }

  // Browsers get the chain as it is, and phones refuse one with a gap.
  if (
    others.length > 0 &&
    !isSelfSigned(leaf) &&
    !others.some((cert) => isIssuer(cert, leaf))
  ) {
    throw new TlsValidationError(
      "The other certificates in the file did not sign this one. Use the chain your certificate came with",
    );
  }

  return describeCertificate(leaf);
}
