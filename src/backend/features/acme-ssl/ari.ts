/**
 * ACME Renewal Information (RFC 9773): the certificate authority says when a
 * certificate should be replaced, and may move that forward when it has to
 * revoke. One without it leaves the time to schedule.ts.
 */

import { X509Certificate } from "node:crypto";
import { safeOutboundFetch } from "../../network/safe-outbound-fetch.js";
import type { OutboundFetch } from "./cloudflare.js";
import { AcmeFailure } from "./failure.js";
import { createTransport, retryAfter } from "./issue.js";
import { directoryUrlFor, type AcmeSettings } from "./settings.js";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const ASK_AGAIN_MS = 6 * HOUR_MS;

export interface RenewalWindow {
  start: Date;
  end: Date;
}

export interface RenewalAnswer {
  /** Names the certificate in the order that replaces it. */
  certificateId: string | null;
  /** Null when the authority gives none, or nothing usable. */
  window: RenewalWindow | null;
  askAgainAt: Date;
  /** A page about why the window moved. */
  explanation: string | null;
}

/** The content of a DER value of this type at `at`, short lengths only. */
function der(data: Buffer, at: number, tag: number): Buffer | null {
  const length = data[at + 1];
  return data[at] === tag && length < 0x80
    ? data.subarray(at + 2, at + 2 + length)
    : null;
}

const AUTHORITY_KEY_ID = Buffer.from("0603551d23", "hex");

function authorityKeyId(raw: Buffer): Buffer | null {
  for (
    let at = raw.indexOf(AUTHORITY_KEY_ID);
    at !== -1;
    at = raw.indexOf(AUTHORITY_KEY_ID, at + 1)
  ) {
    const extension = der(raw, at + AUTHORITY_KEY_ID.length, 0x04);
    const fields = extension && der(extension, 0, 0x30);
    const id = fields && der(fields, 0, 0x80);
    if (id?.length) return id;
  }
  return null;
}

/** RFC 9773, 4.1. Null when the certificate does not name its issuer's key. */
export function certificateId(pem: string): string | null {
  let certificate: X509Certificate;
  try {
    certificate = new X509Certificate(pem);
  } catch {
    return null;
  }
  const keyId = authorityKeyId(certificate.raw);
  if (!keyId) return null;
  const hex = certificate.serialNumber;
  let serial = Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex");
  // DER keeps a zero in front of a number that would read as negative.
  if (serial[0] >= 0x80) serial = Buffer.concat([Buffer.alloc(1), serial]);
  return `${keyId.toString("base64url")}.${serial.toString("base64url")}`;
}

function readWindow(body: unknown): RenewalWindow | null {
  const found = (body as { suggestedWindow?: Record<string, unknown> } | null)
    ?.suggestedWindow;
  const start = new Date(String(found?.start ?? ""));
  const end = new Date(String(found?.end ?? ""));
  return end.getTime() > start.getTime() ? { start, end } : null;
}

/** Any time in the window, so not everyone comes back at once. */
export function pickTime(window: RenewalWindow, random = Math.random()): Date {
  const start = window.start.getTime();
  return new Date(Math.round(start + random * (window.end.getTime() - start)));
}

export interface RenewalDeps {
  fetch?: OutboundFetch;
  networkWaitMs?: number;
}

/** Asks when this certificate should be replaced. Never throws. */
export async function askRenewalTime(
  settings: AcmeSettings,
  certificatePem: string,
  now: Date,
  deps: RenewalDeps = {},
): Promise<RenewalAnswer> {
  const nothing: RenewalAnswer = {
    certificateId: null,
    window: null,
    askAgainAt: new Date(now.getTime() + ASK_AGAIN_MS),
    explanation: null,
  };
  const id = certificateId(certificatePem);
  if (!id) return nothing;

  const directoryUrl = directoryUrlFor(settings);
  const send = createTransport(
    deps.fetch ?? safeOutboundFetch,
    settings.provider === "custom" ? [new URL(directoryUrl).hostname] : [],
    () => undefined,
    deps.networkWaitMs,
  );
  try {
    const directory = JSON.parse((await send({ url: directoryUrl })).data) as {
      renewalInfo?: unknown;
    };
    if (typeof directory.renewalInfo !== "string") return nothing;

    const answer = await send({
      url: `${directory.renewalInfo.replace(/\/$/, "")}/${id}`,
    });
    const body = JSON.parse(answer.data) as { explanationURL?: unknown };
    const window = readWindow(body);
    if (!window) return nothing;
    const asked = retryAfter(
      answer.headers["retry-after"] ?? null,
      now.getTime(),
    );
    // Not more than once a minute, and at least once a day.
    const wait = Math.min(
      Math.max(
        asked ? asked.getTime() - now.getTime() : ASK_AGAIN_MS,
        MINUTE_MS,
      ),
      24 * HOUR_MS,
    );
    return {
      certificateId: id,
      window,
      askAgainAt: new Date(now.getTime() + wait),
      explanation:
        typeof body.explanationURL === "string"
          ? body.explanationURL.slice(0, 500)
          : null,
    };
  } catch (error) {
    // It asked for more time than usual.
    const retryAt = error instanceof AcmeFailure ? error.retryAt : null;
    return retryAt && retryAt > nothing.askAgainAt
      ? { ...nothing, askAgainAt: retryAt }
      : nothing;
  }
}
