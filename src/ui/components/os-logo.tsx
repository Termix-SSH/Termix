import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { OS_LOGO_IDS } from "./os-logo-ids";

// The shapes are big, so they load with the first logo and not with the app.
let paths: Record<string, string> | null = null;

function useLogoPaths(needed: boolean): Record<string, string> | null {
  const [loaded, setLoaded] = useState(paths);
  useEffect(() => {
    if (!needed || loaded) return;
    let gone = false;
    import("./os-logo-paths").then(
      (m) => {
        paths = m.OS_LOGO_PATHS;
        if (!gone) setLoaded(paths);
      },
      // Offline or a new version on the server: the space stays empty.
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [needed, loaded]);
  return loaded;
}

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
  const known = !!id && OS_LOGO_IDS.includes(id);
  const loaded = useLogoPaths(known);
  if (!known) return null;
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
      {loaded && <path d={loaded[id]} />}
    </svg>
  );
}
