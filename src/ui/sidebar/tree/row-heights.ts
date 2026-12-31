import type {
  HostDensity,
  HostTrayTrigger,
} from "@/types/host-sidebar-preferences";
import type { Host } from "@/types/ui-types";
import { RESOURCE_ROW_EXTRA, rendersResourceRow } from "./row-metrics";

export const FOLDER_ROW_HEIGHT = 31.5;
// Two 19px lines plus 5px top and 5px bottom padding.
const COMPACT_HOST_ROW_HEIGHT = 48;
// In click mode the 17.5px chevron adds 4.5px to the 13px name line.
const CLICK_CHEVRON_EXTRA = 4.5;
const HOST_ROW_HEIGHT = 45;
// "always" also draws the connection buttons and the manage row.
const ALWAYS_ROW_HEIGHT = 83;
// "actionsOnly" draws the connection buttons, closed and then opened.
const ACTIONS_ONLY_ROW_HEIGHT = 75.75;
const ACTIONS_ONLY_OPEN_ROW_HEIGHT = 87.5;
// The tag pills and their gap, and the user@address line and its gap.
const TAG_ROW_EXTRA = 18.5;
const ADDRESS_ROW_EXTRA = 14.5;

export interface RowLook {
  density: HostDensity;
  trayTrigger: HostTrayTrigger;
  showTags: boolean;
  showAddress: boolean;
  showResourceBars: boolean;
  /** No pointer to hover with. */
  touch: boolean;
}

/** What the pointer and the menus have open on one row. */
export interface RowOpenState {
  trayOpen: boolean;
  menuOpen: boolean;
  hovered: boolean;
  selectionMode: boolean;
}

/** Whether the tray is opened by a click here rather than by hover. */
function clickOpens({ trayTrigger, touch }: RowLook): boolean {
  if (trayTrigger === "always" || trayTrigger === "actionsOnly") return false;
  return trayTrigger === "click" || touch;
}

function trayShown(look: RowLook, state: RowOpenState): boolean {
  if (look.trayTrigger === "actionsOnly" || clickOpens(look))
    return state.trayOpen || state.menuOpen;
  // In hover mode the tray opens under the pointer, so the row needs the
  // room kept or it covers the one below.
  return !state.selectionMode && (state.hovered || state.menuOpen);
}

/**
 * How tall a host row is likely to be. The list measures the real row, this
 * only places the ones not drawn yet.
 */
export function hostRowHeight(
  host: Host,
  look: RowLook,
  state: RowOpenState,
): number {
  if (look.density === "compact") return COMPACT_HOST_ROW_HEIGHT;
  const chevron = clickOpens(look) ? CLICK_CHEVRON_EXTRA : 0;
  const tags = look.showTags && host.tags?.length ? TAG_ROW_EXTRA : 0;
  const lines = tags - (look.showAddress ? 0 : ADDRESS_ROW_EXTRA);
  // The bars only come with an online host that reported CPU or RAM.
  const bars = rendersResourceRow(host, look.showResourceBars, false)
    ? RESOURCE_ROW_EXTRA
    : 0;
  if (look.trayTrigger === "always")
    return ALWAYS_ROW_HEIGHT + lines + bars + chevron;
  const open = trayShown(look, state);
  // The bars sit inside the tray, so they take room only once it opens.
  const extra = lines + (open ? bars : 0);
  if (look.trayTrigger === "actionsOnly")
    return (
      (open ? ACTIONS_ONLY_OPEN_ROW_HEIGHT : ACTIONS_ONLY_ROW_HEIGHT) + extra
    );
  return (open ? ALWAYS_ROW_HEIGHT : HOST_ROW_HEIGHT) + chevron + extra;
}
