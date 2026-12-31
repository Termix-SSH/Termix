import { OS_LOGO_IDS } from "@/components/os-logo-ids";
import { BeakerIcon, ServerIcon, type Icon } from "@/components/icons";
import { FOLDER_ICON_MAP } from "@/components/folder-style";

const FOLDER_ONLY = new Set(["folder", "folder-open", "folder-git"]);

// Hosts saved by older versions keep Lucide names, so a few extra names map
// onto the same glyphs.
export const GLYPHS: Record<string, Icon> = {
  ...Object.fromEntries(
    Object.entries(FOLDER_ICON_MAP).filter(([id]) => !FOLDER_ONLY.has(id)),
  ),
  "flask-conical": BeakerIcon,
  "server-crash": ServerIcon,
};

const GLYPH_IDS = Object.keys(GLYPHS).filter(
  (id, i, ids) => ids.findIndex((other) => GLYPHS[other] === GLYPHS[id]) === i,
);

/** Every icon a user can pick for a host: OS logos first, then glyphs. */
export const HOST_ICON_IDS: readonly string[] = [...OS_LOGO_IDS, ...GLYPH_IDS];
/** Whether a saved host icon name is one we can draw. */
export function isHostIcon(id: string | null | undefined): id is string {
  return !!id && (OS_LOGO_IDS.includes(id) || Object.hasOwn(GLYPHS, id));
}
