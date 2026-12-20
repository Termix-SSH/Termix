/** Made up content for the gallery. Dev only, never shipped. */

export interface SampleHost {
  id: string;
  name: string;
  address: string;
  user: string;
  status: "online" | "offline" | "unknown";
  cpu: number;
  tags: string;
}

const NAMES = [
  "web",
  "db",
  "cache",
  "mail",
  "backup",
  "build",
  "proxy",
  "vpn",
  "media",
  "files",
];

const STATUSES: SampleHost["status"][] = [
  "online",
  "online",
  "offline",
  "unknown",
];

export function sampleHosts(count: number): SampleHost[] {
  return Array.from({ length: count }, (_, index) => {
    const name = NAMES[index % NAMES.length];
    return {
      id: `host-${index + 1}`,
      name: `${name}-${String(Math.floor(index / NAMES.length) + 1).padStart(2, "0")}`,
      address: `10.0.${Math.floor(index / 250)}.${(index % 250) + 2}`,
      user: index % 3 === 0 ? "root" : "deploy",
      status: STATUSES[index % STATUSES.length],
      cpu: (index * 37) % 101,
      tags: index % 2 === 0 ? "prod" : "lab",
    };
  });
}

export const LONG_TEXT =
  "A name that is much too long to fit in the space it gets, so it has to be cut off at the end";
