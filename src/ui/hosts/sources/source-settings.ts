import type {
  HostSourceInfo,
  SourceOnGone,
  SourcePlacement,
} from "@/types/host-sources";

/** How new hosts from a source sign in, where they go and how it syncs. */
export function sourceSettings(source: HostSourceInfo | null) {
  return {
    // Unset until picked: what suits depends on the saved logins.
    authType: source?.authType ?? "",
    credentialId: source?.credentialId ? String(source.credentialId) : "",
    username: source?.username ?? "",
    folder: source?.folder ?? "",
    placement: (source?.placement ?? "folder") as SourcePlacement,
    keepInSync: source?.keepInSync ?? true,
    intervalMinutes: source?.intervalMinutes ?? 60,
    onGone: (source?.onGone ?? "keep") as SourceOnGone,
  };
}

export type SourceSettings = ReturnType<typeof sourceSettings>;
export type ChangeSourceSettings = (patch: Partial<SourceSettings>) => void;
