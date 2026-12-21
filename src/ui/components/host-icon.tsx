import { cn } from "@/lib/utils";
import { BeakerIcon, ServerIcon, type Icon } from "@/components/icons";
import { FOLDER_ICON_MAP, IconGridPicker } from "@/components/folder-style";
import { OsLogo } from "@/components/os-logo";
import { OS_LOGO_PATHS } from "@/components/os-logo-paths";

const FOLDER_ONLY = new Set(["folder", "folder-open", "folder-git"]);

// Hosts saved by older versions keep Lucide names, so a few extra names map
// onto the same glyphs.
const GLYPHS: Record<string, Icon> = {
  ...Object.fromEntries(
    Object.entries(FOLDER_ICON_MAP).filter(([id]) => !FOLDER_ONLY.has(id)),
  ),
  "flask-conical": BeakerIcon,
  "server-crash": ServerIcon,
};

const OS_IDS = Object.keys(OS_LOGO_PATHS);
const GLYPH_IDS = Object.keys(GLYPHS).filter(
  (id, i, ids) => ids.findIndex((other) => GLYPHS[other] === GLYPHS[id]) === i,
);

/** Every icon a user can pick for a host: OS logos first, then glyphs. */
export const HOST_ICON_IDS: readonly string[] = [...OS_IDS, ...GLYPH_IDS];

/** Whether a saved host icon name is one we can draw. */
export function isHostIcon(id: string | null | undefined): id is string {
  return (
    !!id && (Object.hasOwn(OS_LOGO_PATHS, id) || Object.hasOwn(GLYPHS, id))
  );
}

/** A host icon picked by the user: an OS logo or a glyph, in the text color. */
export function HostIconEl({
  icon,
  label,
  className,
}: {
  icon: string;
  label?: string;
  className?: string;
}) {
  if (Object.hasOwn(OS_LOGO_PATHS, icon)) {
    return <OsLogo id={icon} label={label} className={className} />;
  }
  const Glyph = Object.hasOwn(GLYPHS, icon) ? GLYPHS[icon] : undefined;
  if (!Glyph) return null;
  return (
    <Glyph aria-label={label} className={cn("size-icon shrink-0", className)} />
  );
}

/** The grid of host icons, with "Automatic" first (the OS logo). */
export function HostIconPicker({
  value,
  onChange,
  automatic,
}: {
  value: string;
  onChange: (icon: string) => void;
  automatic: string;
}) {
  return (
    <IconGridPicker
      ids={HOST_ICON_IDS}
      value={isHostIcon(value) ? value : ""}
      onChange={onChange}
      none={automatic}
      render={(id) => <HostIconEl icon={id} className="size-4" />}
    />
  );
}
