import { useSyncExternalStore } from "react";

/**
 * The last OS name each host reported in its stats, kept in the browser so
 * host rows can show an OS logo without asking the host again.
 */
const KEY = "termix_host_os_v1";
const MAX_HOSTS = 2000;

let names: Record<string, string> | null = null;
const listeners = new Set<() => void>();

function read(): Record<string, string> {
  if (names) return names;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    names = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    names = {};
  }
  return names!;
}

export function rememberHostOs(hostId: number | string, os: unknown): void {
  if (typeof os !== "string") return;
  const name = os.trim().slice(0, 120);
  const id = String(hostId);
  const current = read();
  if (!name || current[id] === name) return;
  const next = { ...current, [id]: name };
  const ids = Object.keys(next);
  if (ids.length > MAX_HOSTS) delete next[ids[0]];
  names = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: keep it for this visit only.
  }
  for (const listener of listeners) listener();
}

export function hostOs(hostId: number | string): string | null {
  return read()[String(hostId)] ?? null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    names = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useHostOs(hostId: number | string): string | null {
  return useSyncExternalStore(subscribe, () => hostOs(hostId));
}

/** For tests. */
export function resetHostOs(): void {
  names = null;
}

const MATCHES: [RegExp, string][] = [
  [/raspbian|raspberry/i, "raspberrypi"],
  [/mint/i, "mint"],
  [/ubuntu/i, "ubuntu"],
  [/kali/i, "kali"],
  [/debian/i, "debian"],
  [/fedora/i, "fedora"],
  [/alpine/i, "alpine"],
  [/rocky/i, "rocky"],
  [/alma/i, "alma"],
  [/centos/i, "centos"],
  [/red ?hat|rhel/i, "redhat"],
  [/suse/i, "opensuse"],
  [/manjaro/i, "manjaro"],
  [/arch/i, "arch"],
  [/nixos/i, "nixos"],
  [/gentoo/i, "gentoo"],
  [/freebsd/i, "freebsd"],
  [/windows/i, "windows"],
  [/mac ?os|os x|darwin/i, "apple"],
];

/** The logo id for an OS name, or null when we have none for it. */
export function osLogoId(os: string | null | undefined): string | null {
  if (!os) return null;
  return MATCHES.find(([pattern]) => pattern.test(os))?.[1] ?? null;
}
