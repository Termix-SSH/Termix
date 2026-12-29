import type { FeatureContext } from "../types.js";
import { parseObject } from "../../utils/values.js";
import {
  HOST_CAN_ASK,
  HOST_CERTIFICATES,
  HOST_NAME,
} from "./engine/worker/rdp/host-certificate.js";
import { digest, keepTrust, mayKeep } from "./rd-gateway.js";

/** The host setting with the certificates someone trusted, by host name. */
const TRUSTED_KEY = "rdpCertificates";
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
 * How the engine checks an RDP host: against what was trusted before and what
 * the person just trusted, which is kept when they may edit the host.
 */
export async function hostTrust(
  ctx: FeatureContext,
  hostId: number,
  name: string,
  settings: { rdpIgnoreCert?: unknown; rdpCertificates?: unknown },
  body: Record<string, unknown>,
): Promise<Record<string, string>> {
  if (settings.rdpIgnoreCert) return {};
  const saved = fingerprints(settings.rdpCertificates);
  const answers = fingerprints(body.hostCertificates);
  const added = Object.keys(answers).filter(
    (key) => saved[key] !== answers[key],
  );
  const trusted = fingerprints({ ...saved, ...answers });
  if (added.length > 0 && (await mayKeep(ctx, hostId)))
    await keepTrust(ctx, hostId, {
      key: TRUSTED_KEY,
      value: trusted,
      action: "rdp_certificate_trusted",
      name: added.join(", "),
    });
  return {
    [HOST_NAME]: name,
    [HOST_CERTIFICATES]: JSON.stringify(trusted),
    ...(body.canCheckCertificate === true ? { [HOST_CAN_ASK]: "true" } : {}),
  };
}
