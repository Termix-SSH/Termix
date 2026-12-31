import * as React from "react";
import { isElectron } from "@/lib/electron";
import { getForeignRuntime } from "@/registry/foreign-runtime";
import { useFrameState } from "@/plugin-frame/frame-store";

const MOBILE_BREAKPOINT = 768;

/**
 * Phone layout below the breakpoint. The desktop app always stays desktop.
 * In a plugin frame the frame's own width says nothing (a narrow tile is not
 * a phone), so it follows the shell's answer. The runtime is set before
 * anything renders and never changes.
 */
export function useIsMobile() {
  const runtime = getForeignRuntime();
  const useSource =
    runtime && !runtime.withOwn ? useShellIsMobile : useWindowIsMobile;
  return useSource();
}

function useShellIsMobile() {
  return useFrameState((state) => state.isMobile);
}

const windowIsNarrow = () =>
  !isElectron() && window.innerWidth < MOBILE_BREAKPOINT;

function useWindowIsMobile() {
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
