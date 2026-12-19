import { cn } from "@/lib/utils";
import { OS_LOGO_PATHS } from "./os-logo-paths";

/**
 * A host's OS logo in the text color, so it fits every theme. Returns null
 * for an OS with no logo, so the caller can show its own icon.
 */
export function OsLogo({
  id,
  label,
  className,
}: {
  id: string | null;
  label?: string;
  className?: string;
}) {
  const path = id ? OS_LOGO_PATHS[id] : undefined;
  if (!path) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-os-logo={id}
      className={cn("size-icon shrink-0", className)}
    >
      <path d={path} />
    </svg>
  );
}
