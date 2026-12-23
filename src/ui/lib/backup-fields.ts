/** Choices the two backup screens share: when, and how to reach a bucket. */

export const browserZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function hourOptions(language: string | undefined) {
  const format = new Intl.DateTimeFormat(language, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
  return Array.from({ length: 24 }, (_, hour) => ({
    value: String(hour),
    label: format.format(Date.UTC(1970, 0, 1, hour)),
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
