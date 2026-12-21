import { useMemo, useRef, useState } from "react";
import type { TileSlot } from "@/components/card-grid/layout";
import { useUiPreferencesContext } from "@/contexts/UiPreferencesContext";
import type { OverviewLayouts } from "@/types/overview-layout";
import {
  resetOverview,
  resolveOverview,
  saveOverview,
  setOwnOverview,
} from "./overview-layout";

/**
 * A host's Overview layout, saved with the user's interface preferences:
 * one shared layout plus the hosts that have their own.
 */
export function useOverviewLayout(hostId: string, available: string[]) {
  const ctx = useUiPreferencesContext();
  // Without the provider (tests, pop-out windows) changes live until reload.
  const [local, setLocal] = useState<OverviewLayouts | undefined>();
  const saved = ctx ? ctx.preferences.overview : local;
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const write = (next: OverviewLayouts | undefined) => {
    savedRef.current = next;
    if (ctx) ctx.setOverview(next);
    else setLocal(next);
  };
  const key = available.join(",");
  const resolved = useMemo(
    () => resolveOverview(saved, hostId, key ? key.split(",") : []),
    [saved, hostId, key],
  );
  return {
    ...resolved,
    loaded: ctx?.loaded ?? true,
    save: (shown: TileSlot[]) =>
      write(saveOverview(savedRef.current, hostId, available, shown)),
    setOwn: (on: boolean) =>
      write(setOwnOverview(savedRef.current, hostId, on, resolved.slots)),
    reset: () => write(resetOverview(savedRef.current, hostId, available)),
  };
}
