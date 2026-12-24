import { cn } from "@/lib/utils";
import { IconGridPicker } from "@/components/folder-style";
import { OsLogo } from "@/components/os-logo";
import { OS_LOGO_IDS } from "@/components/os-logo-ids";
import { GLYPHS, HOST_ICON_IDS, isHostIcon } from "@/components/host-icon-ids";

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
  if (OS_LOGO_IDS.includes(icon)) {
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
