import type crypto from "node:crypto";
import type tls from "node:tls";
import { parseObject } from "../../../../../utils/values.js";
import type { Settings } from "../settings.js";
import {
  certificateQuestion,
  type GatewayQuestion,
} from "./gateway/certificate.js";

/** What the server adds to a session's settings to check an RDP or VNC host. */
export const HOST_CHECK_PREFIX = "termix-host-";
/** The host's own name, when a jump host's tunnel is dialed instead. */
export const HOST_NAME = `${HOST_CHECK_PREFIX}name`;
/** JSON with a trusted SHA-256 fingerprint for each host name. */
export const HOST_CERTIFICATES = `${HOST_CHECK_PREFIX}certificates`;
/** "true" when the owner's page asks about a certificate nobody vouches for. */
export const HOST_CAN_ASK = `${HOST_CHECK_PREFIX}can-ask`;

export interface HostCheck {
  /** The name the certificate is for. */
  name: string;
  /** The fingerprint someone trusted for it, or "". */
  trusted: string;
  /** Refuse in the handshake. Off when a person's answer may allow it. */
  strict: boolean;
  /** Null when the certificate is fine or never checked. */
  question(
    socket: tls.TLSSocket,
    certificate: crypto.X509Certificate,
  ): GatewayQuestion | null;
}

/** How to check the host. A redirect leads to another one with its own. */
export function hostCheck(s: Settings, redirect?: string): HostCheck {
  const name = redirect || s.get(HOST_NAME) || s.get("hostname");
  if (s.bool("ignore-cert"))
    return { name, trusted: "", strict: false, question: () => null };
  const trusted = String(
    parseObject(s.get(HOST_CERTIFICATES))?.[name.toLowerCase()] ?? "",
  );
  return {
    name,
    trusted,
    strict: !trusted && !s.bool(HOST_CAN_ASK),
    question: (socket, certificate) => {
      const asked = certificateQuestion(socket, certificate, name, trusted);
      return asked && { ...asked, ofHost: true };
    },
  };
}
