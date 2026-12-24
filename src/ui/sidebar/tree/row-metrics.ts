import { type Host } from "@/types/ui-types";

/** The CPU/RAM bar row, including its pt-[5.25px]. */
export const RESOURCE_ROW_EXTRA = 17.25;

/**
 * Whether a host row renders the resource bars. The list reserves their height
 * only for those rows, so an offline host leaves no gap.
 */
export function rendersResourceRow(
  host: Pick<Host, "online" | "cpu" | "ram">,
  showResourceBars: boolean,
  isCompactDensity: boolean,
): boolean {
  if (!showResourceBars || isCompactDensity) return false;
  if (!host.online) return false;
  return (host.cpu ?? 0) > 0 || (host.ram ?? 0) > 0;
}
