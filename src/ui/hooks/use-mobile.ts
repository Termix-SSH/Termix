import * as React from "react";
import { isElectron } from "@/lib/electron";

const MOBILE_BREAKPOINT = 768;

const windowIsNarrow = () =>
  !isElectron() && window.innerWidth < MOBILE_BREAKPOINT;

/**
 * Phone layout below the breakpoint. The desktop app always stays desktop.
 */
export function useIsMobile() {
  // Right from the first render: state made from it must not start as desktop.
  const [isMobile, setIsMobile] = React.useState(windowIsNarrow);

  React.useEffect(() => {
    if (isElectron()) return;
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => {
      setIsMobile(windowIsNarrow());
    };
    mql.addEventListener("change", onChange);
    onChange();
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return isMobile;
}
