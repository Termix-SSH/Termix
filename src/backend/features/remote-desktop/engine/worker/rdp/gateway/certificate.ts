import crypto from "node:crypto";
import type tls from "node:tls";
import { Status } from "../../../protocol.js";
import { GatewayError } from "./packets.js";

/** What the person is shown before they trust a gateway or host certificate. */
interface CertificateQuestion {
  kind: "certificate";
  /** The certificate is the RDP host's own, and `gateway` is that host. */
  ofHost?: true;
  gateway: string;
  fingerprint: string;
  subject: string;
  issuer: string;
  validTo: string;
  reason: string;
  /** Another certificate was confirmed for this gateway before. */
  changed: boolean;
}

interface ConsentQuestion {
  kind: "consent";
  gateway: string;
  text: string;
  /** Comes back with the answer, so a new text is asked again. */
  digest: string;
}

/** Whether the handshake vouched for the certificate, and why not. */
export interface CertificateVerdict {
  authorized: boolean;
  authorizationError?: unknown;
}

export type GatewayQuestion = CertificateQuestion | ConsentQuestion;

/** The gateway or host waits for a yes from the person. */
export class GatewayQuestionError extends GatewayError {
  constructor(
    message: string,
    readonly question: GatewayQuestion,
  ) {
    super(message, Status.UPSTREAM_ERROR);
  }
}

export function fingerprint(der: Buffer): string {
  return crypto.createHash("sha256").update(der).digest("hex");
}

/** SHA-384 and SHA-512 with RSA or ECDSA, as the bytes of their OID. */
const LONG_HASHES: Record<string, string> = {
  "2a864886f70d01010c": "sha384",
  "2a8648ce3d040303": "sha384",
  "2a864886f70d01010d": "sha512",
  "2a8648ce3d040304": "sha512",
};

/** Where a DER value starts and ends. */
function der(data: Buffer, at: number): { start: number; end: number } {
  let length = data.readUInt8(at + 1);
  let start = at + 2;
  if (length & 0x80) {
    const bytes = length & 0x7f;
    length = data.readUIntBE(start, bytes);
    start += bytes;
  }
  return { start, end: start + length };
}

function signatureHash(certificate: Buffer): string {
  try {
    const signed = der(certificate, der(certificate, 0).start);
    const oid = der(certificate, der(certificate, signed.end).start);
    return (
      LONG_HASHES[certificate.subarray(oid.start, oid.end).toString("hex")] ??
      "sha256"
    );
  } catch {
    return "sha256";
  }
}

/** RFC 5929's tls-server-end-point, with the hash Windows picks. */
export function channelBinding(certificate: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from("tls-server-end-point:"),
    crypto.createHash(signatureHash(certificate)).update(certificate).digest(),
  ]);
}

const short = (value: string | undefined) => (value ?? "").slice(0, 300);

/**
 * What to ask about a certificate. Null when a known CA signed it for this
 * name, or when it is the one the person confirmed.
 */
export function certificateQuestion(
  socket: CertificateVerdict,
  certificate: crypto.X509Certificate,
  gateway: string,
  trusted: string,
): CertificateQuestion | null {
  if (socket.authorized) return null;
  const found = fingerprint(certificate.raw);
  if (trusted === found) return null;
  return {
    kind: "certificate",
    gateway,
    fingerprint: found,
    subject: short(certificate.subject),
    issuer: short(certificate.issuer),
    validTo: short(certificate.validTo),
    reason: short(String(socket.authorizationError ?? "unknown")),
    changed: trusted !== "",
  };
}

/** The gateway's certificate, once it is trusted. Asks when it is not. */
export function checkCertificate(
  socket: tls.TLSSocket,
  gateway: string,
  trusted: string,
): Buffer {
  const certificate = socket.getPeerX509Certificate();
  if (!certificate)
    throw new GatewayError("The RD Gateway sent no certificate");
  const question = certificateQuestion(socket, certificate, gateway, trusted);
  if (!question) return Buffer.from(certificate.raw);
  throw new GatewayQuestionError(
    question.changed
      ? "The RD Gateway's certificate is not the one that was trusted before"
      : `The RD Gateway's certificate is not trusted: ${question.reason}`,
    question,
  );
}
