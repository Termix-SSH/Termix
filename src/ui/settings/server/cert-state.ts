import type { TlsStatus } from "@/api/tls-api";

export type CertState = "none" | "valid" | "expiring" | "expired";

export const DAY_MS = 86_400_000;

export function certState(
  status: TlsStatus | null,
  renewing = false,
  now = Date.now(),
): CertState {
  const cert = status?.certificate;
  if (!cert) return "none";
  const end = new Date(cert.notAfter).getTime();
  if (end <= now) return "expired";
  // One that renews by itself is only late in the last sixth of its life.
  const life = end - new Date(cert.notBefore).getTime();
  const soon = renewing
    ? Math.min(7 * DAY_MS, life / 6)
    : Math.min(30 * DAY_MS, life / 3);
  if (end - now < soon) return "expiring";
  return "valid";
}
