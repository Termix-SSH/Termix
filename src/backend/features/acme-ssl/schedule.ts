/** When to renew, when to try again, and when to leave the CA alone. */

import type { TlsCertificateInfo } from "../../tls/certificate.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WARN_DAYS = 7;
const RETRY_HOURS = [1, 3, 6, 12, 24];

export type RenewalReason = "missing" | "self-signed" | "domain" | "expiring";

/** After two thirds of its life, for an authority that does not say. */
export function twoThirds(cert: TlsCertificateInfo): Date {
  const start = Date.parse(cert.notBefore);
  return new Date(start + ((Date.parse(cert.notAfter) - start) * 2) / 3);
}

/**
 * The time the authority picked, but at most once a day, so a wrong answer
 * can't make Termix ask for one certificate after the other.
 */
export function noSooner(at: Date, cert: TlsCertificateInfo): Date {
  const start = Date.parse(cert.notBefore);
  const life = Date.parse(cert.notAfter) - start;
  return new Date(Math.max(at.getTime(), start + Math.min(DAY_MS, life / 10)));
}

/**
 * The end is near: a week, or less for one that lives shorter. A certificate
 * that renews normally never gets here.
 */
export function endsSoon(cert: TlsCertificateInfo, now: Date): boolean {
  const end = Date.parse(cert.notAfter);
  const life = end - Date.parse(cert.notBefore);
  return end - now.getTime() <= Math.min(WARN_DAYS * DAY_MS, life / 6);
}

/** Failing for a third of the time that was left when it started. */
export function failedTooLong(
  since: Date,
  cert: TlsCertificateInfo,
  now: Date,
): boolean {
  const left = Date.parse(cert.notAfter) - since.getTime();
  return now.getTime() >= since.getTime() + left / 3;
}

export function covers(cert: TlsCertificateInfo, domain: string): boolean {
  const wildcard = `*.${domain.split(".").slice(1).join(".")}`;
  return cert.names.some((name) =>
    [domain, wildcard].includes(name.toLowerCase()),
  );
}

/** Why the served certificate should be replaced, or null to keep it. */
export function renewalReason(
  cert: TlsCertificateInfo | null,
  domain: string,
  now: Date,
  renewAt = cert && twoThirds(cert),
): RenewalReason | null {
  if (!cert) return "missing";
  if (cert.selfSigned) return "self-signed";
  if (!covers(cert, domain)) return "domain";
  return renewAt! <= now ? "expiring" : null;
}

/**
 * Waits longer after each failure in a row, up to a day, or a quarter of the
 * time the certificate has left.
 */
export function nextTry(
  lastAttempt: Date,
  failures: number,
  retryAt: Date | null,
  end: Date | null = null,
): Date {
  const hours = RETRY_HOURS[Math.min(failures, RETRY_HOURS.length) - 1] ?? 0;
  let wait = hours * HOUR_MS;
  const left = end ? end.getTime() - lastAttempt.getTime() : 0;
  if (left > 0) wait = Math.min(wait, Math.max(left / 4, HOUR_MS));
  return new Date(
    Math.max(lastAttempt.getTime() + wait, retryAt?.getTime() ?? 0),
  );
}

export interface Order {
  domain: string;
  at: string;
  ok: boolean;
}

/** Orders old enough that no limit counts them any more are dropped. */
export function recentOrders(orders: Order[], now: Date): Order[] {
  return orders.filter(
    (order) => Date.parse(order.at) > now.getTime() - 7 * DAY_MS,
  );
}

/**
 * Let's Encrypt allows 5 certificates for a name in 7 days and 5 failed
 * checks in an hour, then locks it out. Termix stops one short of both.
 */
export function limitedUntil(
  orders: Order[],
  domain: string,
  now: Date,
): Date | null {
  const wait = (ok: boolean, windowMs: number): number => {
    const times = orders
      .filter((order) => order.domain === domain && order.ok === ok)
      .map((order) => Date.parse(order.at) + windowMs)
      .filter((end) => end > now.getTime())
      .sort((a, b) => b - a);
    return times[3] ?? 0;
  };
  const until = Math.max(wait(true, 7 * DAY_MS), wait(false, HOUR_MS));
  return until ? new Date(until) : null;
}
