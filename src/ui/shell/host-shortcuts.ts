import type { DesktopHostShortcut } from "@/types/desktop-bridge";

const MAX_EACH = 8;

interface ShortcutHost {
  id: number | string;
  name?: string | null;
  ip?: string | null;
  pin?: boolean | null;
}

/**
 * The pinned hosts and the last used ones, of those the person sees now.
 * `recent` is the activity list, newest first.
 */
export function hostShortcuts(
  hosts: ShortcutHost[],
  recent: { hostId: number }[],
): DesktopHostShortcut[] {
  const shortcut = (host: ShortcutHost, pinned: boolean) => ({
    id: Number(host.id),
    name: host.name || host.ip || `#${host.id}`,
    pinned,
  });
  const pinned = hosts
    .filter((host) => host.pin)
    .slice(0, MAX_EACH)
    .map((host) => shortcut(host, true));

  const byId = new Map(hosts.map((host) => [Number(host.id), host]));
  const taken = new Set(pinned.map((entry) => entry.id));
  const used: DesktopHostShortcut[] = [];
  for (const { hostId } of recent) {
    const host = byId.get(hostId);
    if (!host || taken.has(hostId)) continue;
    taken.add(hostId);
    used.push(shortcut(host, false));
    if (used.length === MAX_EACH) break;
  }
  return [...pinned, ...used];
}
