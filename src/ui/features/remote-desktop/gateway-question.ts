/** What the engine asks about an RD Gateway or the host's own certificate. */
export type GatewayQuestion =
  | {
      kind: "certificate";
      /** The certificate is the RDP host's own, and `gateway` is that host. */
      ofHost?: true;
      gateway: string;
      fingerprint: string;
      subject: string;
      issuer: string;
      validTo: string;
      reason: string;
      /** Another certificate was trusted for this gateway before. */
      changed: boolean;
    }
  | {
      kind: "consent";
      gateway: string;
      text: string;
      digest: string;
    };

/** The answers a session carries, so a reconnect does not ask again. */
export interface GatewayAnswers {
  certificate?: string;
  consent?: string;
  /** Trusted fingerprints by host name. A farm has more than one server. */
  hosts?: Record<string, string>;
}

export function parseGatewayQuestion(
  json: string | undefined,
): GatewayQuestion | null {
  let raw: Record<string, unknown> | null;
  try {
    raw = JSON.parse(json ?? "") as Record<string, unknown> | null;
  } catch {
    return null;
  }
  const text = (key: string) => String(raw?.[key] ?? "");
  if (raw?.kind === "certificate" && text("fingerprint"))
    return {
      kind: "certificate",
      ...(raw.ofHost === true ? { ofHost: true } : {}),
      gateway: text("gateway"),
      fingerprint: text("fingerprint"),
      subject: text("subject"),
      issuer: text("issuer"),
      validTo: text("validTo"),
      reason: text("reason"),
      changed: raw.changed === true,
    };
  if (raw?.kind === "consent" && text("digest"))
    return {
      kind: "consent",
      gateway: text("gateway"),
      text: text("text"),
      digest: text("digest"),
    };
  return null;
}

/** The answers with a yes to this question added. */
export function acceptQuestion(
  answers: GatewayAnswers,
  question: GatewayQuestion,
): GatewayAnswers {
  if (question.kind === "consent")
    return { ...answers, consent: question.digest };
  const { fingerprint, gateway, ofHost } = question;
  return ofHost
    ? { ...answers, hosts: { ...answers.hosts, [gateway]: fingerprint } }
    : { ...answers, certificate: fingerprint };
}
