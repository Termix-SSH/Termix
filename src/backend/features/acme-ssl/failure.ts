/** Why a certificate could not be had, as a code the app has plain words for. */

import { featureLocale } from "../strings.js";
import type { AcmeCheck } from "./settings.js";

export type AcmeFailureCode =
  /** The certificate authority could not open the domain on port 80. */
  | "unreachable"
  /** Something else answered there. */
  | "wrongAnswer"
  /** The domain has no address. */
  | "noDns"
  /** The DNS record was not seen. */
  | "dnsCheck"
  | "caa"
  | "rejected"
  | "email"
  | "accountRequired"
  | "rateLimited"
  /** Termix's own brake, before the certificate authority's. */
  | "tooSoon"
  | "directory"
  | "directoryTls"
  | "directoryPrivate"
  | "cloudflare"
  | "cloudflareToken"
  | "cloudflareZone"
  /** The setup used the DNS plugin, which is gone. */
  | "dnsPlugin"
  | "incomplete"
  | "install"
  /** Installed, but the running server does not use it yet. */
  | "notServed"
  | "stopped"
  | "other";

export class AcmeFailure extends Error {
  constructor(
    readonly code: AcmeFailureCode,
    /** What the other side said, in its own words. */
    readonly detail: string | null = null,
    /** When it makes sense to try again. */
    readonly retryAt: Date | null = null,
  ) {
    super(detail ?? code);
    this.name = "AcmeFailure";
  }
}

/** An error document from the certificate authority (RFC 8555, 6.7). */
export interface AcmeProblem {
  type: string;
  detail: string;
}

const PREFIX = "urn:ietf:params:acme:error:";

/** The problem in an answer: the answer itself, or one on an order or check. */
export function problemIn(body: string): AcmeProblem | null {
  if (!body.includes(PREFIX)) return null;
  try {
    const data = JSON.parse(body) as Record<string, unknown>;
    for (const entry of [data, data.error] as Array<
      Record<string, unknown> | undefined
    >) {
      if (typeof entry?.type !== "string" || !entry.type.startsWith(PREFIX))
        continue;
      return {
        type: entry.type.slice(PREFIX.length),
        detail: String(entry.detail ?? "").slice(0, 500),
      };
    }
  } catch {
    // not JSON
  }
  return null;
}

export function failureFromProblem(
  problem: AcmeProblem,
  check: AcmeCheck,
): AcmeFailure {
  const http = check === "http-01";
  const codes: Record<string, AcmeFailureCode> = {
    connection: http ? "unreachable" : "dnsCheck",
    dns: http ? "noDns" : "dnsCheck",
    unauthorized: http ? "wrongAnswer" : "dnsCheck",
    incorrectResponse: http ? "wrongAnswer" : "dnsCheck",
    caa: "caa",
    rejectedIdentifier: "rejected",
    unsupportedIdentifier: "rejected",
    invalidContact: "email",
    unsupportedContact: "email",
    externalAccountRequired: "accountRequired",
    rateLimited: "rateLimited",
    serverInternal: "directory",
  };
  return new AcmeFailure(codes[problem.type] ?? "other", problem.detail);
}

/** A failed connection to the certificate authority. */
export function failureFromNetwork(error: unknown): AcmeFailure {
  let last = "";
  for (
    let current = error, depth = 0;
    current instanceof Error && depth < 5;
    current = current.cause, depth += 1
  ) {
    const code = String((current as NodeJS.ErrnoException).code ?? "");
    if (/not allowed$/.test(current.message)) {
      return new AcmeFailure("directoryPrivate");
    }
    if (/CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS|ERR_SSL|EPROTO/.test(code)) {
      return new AcmeFailure("directoryTls", current.message);
    }
    last = current.message;
  }
  return new AcmeFailure("directory", last || null);
}

/** For alerts and the server log: the English text the app shows. */
export function describeFailure(failure: AcmeFailure, domain: string): string {
  const strings = featureLocale("acme-ssl", "en") as {
    failure?: Record<string, string>;
  } | null;
  const text = (
    strings?.failure?.[failure.code] ?? "The request failed."
  ).replaceAll("{{domain}}", domain);
  return failure.detail ? `${text} (${failure.detail})` : text;
}
