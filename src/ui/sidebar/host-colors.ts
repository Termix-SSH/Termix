// The color each saved host shows: its own, else the nearest folder's. Kept
// here so the tree, the tabs and the tool row agree.
import { useSyncExternalStore } from "react";
import { createListeners } from "@/lib/listeners";
import { DEFAULT_FOLDER_COLOR } from "@/theme/picker-colors";
import { tagColor, type TagColor } from "@/theme/tag-colors";

interface ColoredHost {
  id: number | string;
  color?: string | null;
  folder?: string | null;
}

let colors = new Map<string, TagColor>();
const listeners = createListeners();

export function setHostColors(
  hosts: ColoredHost[],
  folders: { name: string; color?: string | null }[],
): void {
  // The default folder color was often saved by accident, so it marks nothing.
  const folderColors = new Map(
    folders
      .filter((f) => f.color?.toLowerCase() !== DEFAULT_FOLDER_COLOR)
      .map((f) => [f.name, tagColor(f.color)]),
  );
  const fromFolders = (path: string): TagColor | null => {
    const parts = path.split(" / ");
    while (parts.length) {
      const color = folderColors.get(parts.join(" / "));
      if (color) return color;
      parts.pop();
    }
    return null;
  };
  const next = new Map<string, TagColor>();
  for (const host of hosts) {
    const color = tagColor(host.color) ?? fromFolders(host.folder ?? "");
    if (color) next.set(String(host.id), color);
  }
  colors = next;
  listeners.emit();
}

export function useHostColor(
  hostId: number | string | null | undefined,
): TagColor | null {
  return useSyncExternalStore(listeners.subscribe, () =>
    hostId == null ? null : (colors.get(String(hostId)) ?? null),
  );
}
