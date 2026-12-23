import type { PluginHostRecord } from "@/app-api";

/** Muting is for everyone, so it takes edit rights on the host. */
export function canMute(
  host: Pick<PluginHostRecord, "isShared" | "permissionLevel">,
): boolean {
  return (
    !host.isShared ||
    host.permissionLevel === "edit" ||
    host.permissionLevel === "manage"
  );
}

/** Every folder these hosts sit in, parents included. */
export function folderPaths(
  hosts: Array<Pick<PluginHostRecord, "folder">>,
): string[] {
  const paths = new Set<string>();
  for (const host of hosts) {
    const parts = host.folder ? host.folder.split(" / ") : [];
    for (let at = 1; at <= parts.length; at++) {
      paths.add(parts.slice(0, at).join(" / "));
    }
  }
  return [...paths].sort((a, b) => a.localeCompare(b));
}

export function formatWhen(iso: string, language: string): string {
  return new Intl.DateTimeFormat(language, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  }).format(new Date(iso));
}
