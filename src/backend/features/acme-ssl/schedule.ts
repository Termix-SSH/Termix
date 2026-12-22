/** When to renew, when to try again, and when to leave the CA alone. */

import type { TlsCertificateInfo } from "../../tls/certificate.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const RETRY_HOURS = [1, 3, 6, 12, 24];

export type RenewalReason = "missing" | "self-signed" | "domain" | "expiring";

/** A third of its life before the end, and at most 30 days. */
export function renewAt(cert: TlsCertificateInfo): Date {
  const end = Date.parse(cert.notAfter);
  const life = end - Date.parse(cert.notBefore);
  return new Date(end - Math.min(30 * DAY_MS, life / 3));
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
): RenewalReason | null {
  if (!cert) return "missing";
  if (cert.selfSigned) return "self-signed";
  if (!covers(cert, domain)) return "domain";
  return renewAt(cert) <= now ? "expiring" : null;
}

/** Waits longer after each failure in a row, up to a day. */
export function nextTry(
  lastAttempt: Date,
  failures: number,
  retryAt: Date | null,
): Date {
  const hours = RETRY_HOURS[Math.min(failures, RETRY_HOURS.length) - 1] ?? 0;
  const at = lastAttempt.getTime() + hours * HOUR_MS;
  return new Date(Math.max(at, retryAt?.getTime() ?? 0));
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
