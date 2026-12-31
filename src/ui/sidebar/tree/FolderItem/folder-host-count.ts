import type { HostFolder } from "@/types/ui-types";
import { collectAllHosts } from "@/sidebar/tree/visible-rows";

// Counts sub-hosts too, so it matches the online count.

export function folderHostCount(folder: HostFolder): number {
  return collectAllHosts(folder.children).length;
}
