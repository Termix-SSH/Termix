import type { FeatureContext } from "../types.js";
import { parseObject } from "../../utils/values.js";
import {
  HOST_CAN_ASK,
  HOST_CERTIFICATES,
  HOST_NAME,
} from "./engine/worker/rdp/host-certificate.js";
import { digest, keepTrust, mayKeep } from "./rd-gateway.js";

/** The host settings with the certificates someone trusted, by host name. */
const TRUSTED_KEYS = {
  rdp: "rdpCertificates",
  vnc: "vncCertificates",
} as const;
/** A load balanced farm has one for each server. */
const MAX_NAMES = 50;

function fingerprints(value: unknown): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [name, text] of Object.entries(parseObject(value) ?? {})) {
    const fingerprint = digest(text);
    if (fingerprint && name.length <= 255)
      found[name.toLowerCase()] = fingerprint;
  }
  return Object.fromEntries(Object.entries(found).slice(-MAX_NAMES));
}

/**
 * How the engine checks an RDP or VNC host: against what was trusted before and what
 * the person just trusted, which is kept when they may edit the host.
 */
export async function hostTrust(
  ctx: FeatureContext,
  host: { id: number; name: string; protocol: keyof typeof TRUSTED_KEYS },
  stored: unknown,
  body: Record<string, unknown>,
): Promise<Record<string, string>> {
  const { id, name, protocol } = host;
  const saved = fingerprints(stored);
  const answers = fingerprints(body.hostCertificates);
  const added = Object.keys(answers).filter(
    (key) => saved[key] !== answers[key],
  );
  const trusted = fingerprints({ ...saved, ...answers });
  if (added.length > 0 && (await mayKeep(ctx, id)))
    await keepTrust(ctx, id, {
      key: TRUSTED_KEYS[protocol],
      value: trusted,
      action: `${protocol}_certificate_trusted`,
      name: added.join(", "),
    });
  return {
    [HOST_NAME]: name,
    [HOST_CERTIFICATES]: JSON.stringify(trusted),
    ...(body.canCheckCertificate === true ? { [HOST_CAN_ASK]: "true" } : {}),
  };
}
