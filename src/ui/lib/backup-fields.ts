import { formatClock } from "@/lib/format";

/** Choices the two backup screens share: when, and how to reach a bucket. */

export function hourOptions() {
  return Array.from({ length: 24 }, (_, hour) => ({
    value: String(hour),
    label: formatClock(hour, 0),
  }));
}

export function zoneOptions(current: string) {
  const known = Intl.supportedValuesOf?.("timeZone") ?? [];
  return (known.includes(current) ? known : [current, ...known]).map(
    (zone) => ({
      value: zone,
      label: zone,
    }),
  );
}

/** Unless chosen, off for Amazon and on for everything else. */
export const pathStyleFor = (endpoint: string, chosen: boolean | null) =>
  chosen ?? !(endpoint.trim() === "" || /\.amazonaws\.com\b/.test(endpoint));
