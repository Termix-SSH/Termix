import { readLocalJson, saveLocalJson } from "@/lib/local-storage";
import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";

/**
 * The last OS name each host reported in its stats, kept in the browser so
 * host rows can show an OS logo without asking the host again.
 */
const KEY = "termix_host_os_v1";
const MAX_HOSTS = 2000;

let names: Record<string, string> | null = null;
const listeners = createListeners();

function read(): Record<string, string> {
  if (names) return names;
  const raw = readLocalJson(KEY);
  names =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, string>)
      : {};
  return names;
}

let report: ((hostId: string, os: string) => void) | null = null;

/** Who hears of a name this browser had not seen for a host. */
export function onNewHostOs(listener: (hostId: string, os: string) => void) {
  report = listener;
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
  saveLocalJson(KEY, next);
  listeners.emit();
  report?.(id, name);
}

export function hostOs(hostId: number | string): string | null {
  return read()[String(hostId)] ?? null;
}

function subscribe(listener: () => void) {
  const leave = listeners.subscribe(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    names = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    leave();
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

// Most specific first: Pop!_OS, Zorin and Mint say Ubuntu too, Proxmox says
// Debian, and so on.
const MATCHES: [RegExp, string][] = [
  [/raspbian|raspberry/i, "raspberrypi"],
  [/proxmox|\bpve\b/i, "proxmox"], // plugin-id-ok: OS logo id
  [/truenas|freenas/i, "truenas"],
  [/unraid/i, "unraid"],
  [/openwrt|\blede\b/i, "openwrt"],
  [/pfsense/i, "pfsense"],
  [/opnsense/i, "opnsense"],
  [/pop!?_?os/i, "popos"],
  [/zorin/i, "zorin"],
  [/elementary/i, "elementary"],
  [/mint/i, "mint"],
  [/ubuntu/i, "ubuntu"],
  [/kali/i, "kali"],
  [/deepin/i, "deepin"],
  [/debian/i, "debian"],
  [/qubes/i, "qubes"],
  [/fedora/i, "fedora"],
  [/alpine/i, "alpine"],
  [/rocky/i, "rocky"],
  [/alma/i, "alma"],
  [/centos/i, "centos"],
  [/red ?hat|rhel/i, "redhat"],
  [/suse/i, "opensuse"],
  [/manjaro/i, "manjaro"],
  [/endeavour/i, "endeavouros"],
  [/arch/i, "arch"],
  [/void linux/i, "void"],
  [/solus/i, "solus"],
  [/slackware/i, "slackware"],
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
