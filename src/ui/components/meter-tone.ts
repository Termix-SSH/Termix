/** The state a usage percent is in: ok, then warn from 75, error from 90. */

export function meterTone(
  percent: number | null,
): "ok" | "warn" | "error" | "none" {
  if (percent === null) return "none";
  if (percent >= 90) return "error";
  if (percent >= 75) return "warn";
  return "ok";
}
