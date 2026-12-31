import { useCallback, useEffect, useRef, useState } from "react";
import { useToast, useTranslation } from "@/app-api";
import {
  cancelTunnel,
  connectTunnel,
  disconnectTunnel,
  subscribeTunnelStatuses,
  type TunnelStatusMap,
} from "./api";
import { connectRequestFor } from "./host-tunnels";
import { isActive, tunnelState, type TunnelRow } from "./tunnel-model";

type Action = "start" | "stop" | "cancel";

/** A request stays busy until the status stream confirms the new state. */
export function useTunnelActions(visible = true) {
  const { t } = useTranslation();
  const toast = useToast();
  const [statuses, setStatuses] = useState<TunnelStatusMap>({});
  const [pending, setPending] = useState<Record<string, Action>>({});
  const actions = useRef(new Map<string, Action>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const finish = useCallback((key: string) => {
    actions.current.delete(key);
    clearTimeout(timers.current.get(key));
    timers.current.delete(key);
    setPending((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  useEffect(() => {
    if (!visible) return;
    return subscribeTunnelStatuses((next) => {
      setStatuses(next);
      for (const [key, action] of actions.current) {
        const state = tunnelState(next[key]);
        if (action === "start" ? state !== "DISCONNECTED" : !isActive(state)) {
          finish(key);
        }
      }
    });
  }, [visible, finish]);

  useEffect(
    () => () => {
      for (const timer of timers.current.values()) clearTimeout(timer);
      timers.current.clear();
      actions.current.clear();
    },
    [],
  );

  const run = async (row: TunnelRow, action: Action) => {
    if (!row.host || actions.current.has(row.key)) return;
    actions.current.set(row.key, action);
    setPending((prev) => ({ ...prev, [row.key]: action }));
    try {
      if (action === "start")
        await connectTunnel(connectRequestFor(row.host, row.index, row.tunnel));
      else if (action === "stop") await disconnectTunnel(row.key);
      else await cancelTunnel(row.key);
      if (actions.current.has(row.key)) {
        timers.current.set(
          row.key,
          setTimeout(() => {
            finish(row.key);
            toast.error(t("tunnels.manualControlError"));
          }, 15000),
        );
      }
    } catch {
      finish(row.key);
      toast.error(t("tunnels.manualControlError"));
    }
  };

  return { statuses, pending, run };
}
