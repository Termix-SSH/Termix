import { useEffect, useState } from "react";
import {
  useHostActions,
  type HostActionDef,
} from "@/registry/host-contributions";
import { usePluginStore } from "@/registry/plugin-store";
import { quickConnectTargets } from "@/sidebar/quick-connect-host";
import type { Host } from "@/types/ui-types";

/** How long an empty list of ways to connect counts as still loading. */
const TARGET_WAIT_MS = 4_000;

/** The ways to open the unsaved host. */
export function useQuickConnectTargets(
  host: Host,
  unavailable: boolean,
): { actions: HostActionDef[]; targets: HostActionDef[]; loading: boolean } {
  const actions = useHostActions();
  const targets = unavailable ? [] : quickConnectTargets(actions, host);

  // Plugins answer which of them can connect a moment after they start, so
  // an empty list means "still asking" until a short wait passes.
  const { settled } = usePluginStore();
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (targets.length > 0 || !settled) {
      setWaited(false);
      return;
    }
    const timer = setTimeout(() => setWaited(true), TARGET_WAIT_MS);
    return () => clearTimeout(timer);
  }, [targets.length, settled]);
  const loading =
    targets.length === 0 &&
    (!settled ||
      (actions.some((action) => action.kind === "connect") && !waited));

  return { actions, targets, loading };
}
