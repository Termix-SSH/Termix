import { useEffect, useState } from "react";

/** Whether a CSS media query matches now. False where there are none. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches,
  );
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

const WIDE_BREAKPOINT = 1280;

/** A window with no room for every column beside both sidebars. */
export function useIsCompact(): boolean {
  return useMediaQuery(`(max-width: ${WIDE_BREAKPOINT - 1}px)`);
}
