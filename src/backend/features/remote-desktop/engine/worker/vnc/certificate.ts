import tls from "node:tls";
import { HOST_CAN_ASK, hostCheck } from "../rdp/host-certificate.js";
import {
  fingerprint,
  type GatewayQuestion,
} from "../rdp/gateway/certificate.js";
import type { RemoteHost } from "../remote.js";

/** Stands for a server that shows no certificate, once someone accepts that. */
const NO_CERTIFICATE = fingerprint(Buffer.alloc(0));

function questionFor(
  host: RemoteHost,
  secure: tls.TLSSocket | null,
): GatewayQuestion | null {
  const check = hostCheck(host.settings);
  const certificate = secure?.getPeerX509Certificate();
  if (secure && certificate) return check.question(secure, certificate);
  // Most VNC servers have none, so that only matters when this one had.
  if (!check.trusted || check.trusted === NO_CERTIFICATE) return null;
  return {
    kind: "certificate",
    ofHost: true,
    gateway: check.name,
    fingerprint: NO_CERTIFICATE,
    subject: "-",
    issuer: "-",
    validTo: "",
    reason: "The server no longer shows a certificate",
    changed: true,
  };
}

/**
 * Whether to go on with a VNC server, before any login leaves. A certificate
 * nobody vouches for is asked about once. Clients that can't ask connect as
 * they always did, unless it is not the one that was trusted.
 */
export function trustsServer(
  host: RemoteHost,
  secure: tls.TLSSocket | null,
): boolean {
  const question = questionFor(host, secure);
  if (!question) return true;
  if (host.settings.bool(HOST_CAN_ASK)) {
    host.ask(question);
    return false;
  }
  return question.kind === "certificate" && !question.changed;
}
