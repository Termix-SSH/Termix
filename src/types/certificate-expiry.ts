/**
 * When a certificate is worth a warning. The server's alerts and the warning
 * color on screen go by the same rules.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_MS = 14 * DAY_MS;
const LAST_MS = 3 * DAY_MS;

export type CertificateStage = "fine" | "soon" | "last" | "over";

/**
 * "soon" once less than 14 days or a quarter of its life is left, whichever is
 * shorter, so short certificates that renew by themselves stay quiet. "last"
 * at 3 days for one that lives longer than 14 days. Times are epoch ms.
 */
export function certificateStage(
  validFrom: number,
  validTo: number,
  now: number,
): CertificateStage {
  if (!Number.isFinite(validTo)) return "fine";
  const left = validTo - now;
  if (left <= 0) return "over";
  const life = Number.isFinite(validFrom) ? validTo - validFrom : Infinity;
  const window = life > 0 ? Math.min(WINDOW_MS, life / 4) : WINDOW_MS;
  if (left >= window) return "fine";
  return life > WINDOW_MS && left <= LAST_MS ? "last" : "soon";
}

const RANK: Record<CertificateStage, number> = {
  fine: 0,
  soon: 1,
  last: 2,
  over: 3,
};

/** Whether `stage` is news to someone who has heard of `told`. */
export function isLaterStage(
  stage: CertificateStage,
  told: CertificateStage | undefined,
): boolean {
  return RANK[stage] > RANK[told ?? "fine"];
}
