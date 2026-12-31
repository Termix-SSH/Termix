import React from "react";
import { useSettings } from "@/app-api";
import { backgroundGraceMs } from "../live-metrics";

/**
 * Alt-tabbing away must not drop the session: the page only counts as hidden
 * after it stays hidden for the user's grace period (backgroundGraceS).
 */
export function usePageVisible(): boolean {
  const [visible, setVisible] = React.useState(!document.hidden);
  const graceMs = backgroundGraceMs(
    useSettings("user").values.backgroundGraceS,
  );
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVis = () => {
      clearTimeout(timer);
      if (!document.hidden) return setVisible(true);
      timer = setTimeout(() => setVisible(false), graceMs);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [graceMs]);
  return visible;
}
