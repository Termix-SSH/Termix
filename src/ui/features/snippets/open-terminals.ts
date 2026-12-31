import { useShell, invokeAction } from "@/app-api";
import { runVisibleInterval } from "@/lib/visible-interval";
import { useState, useEffect } from "react";
import type { OpenTerminal } from "@/features/snippets/TargetTerminals";
import type { RunTarget } from "@/features/snippets/use-snippet-runner";

/** The open terminal sessions, refreshed while the panel is on screen. */
export function useOpenTerminals(enabled = true): OpenTerminal[] {
  const tabs = useShell()?.tabs.list;
  const [terminals, setTerminals] = useState<OpenTerminal[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () => {
      void invokeAction("terminal.listSessions")
        .then((result) => {
          if (cancelled) return;
          const next = Array.isArray(result) ? (result as OpenTerminal[]) : [];
          setTerminals((prev) =>
            prev.length === next.length &&
            prev.every(
              (item, i) =>
                item.id === next[i].id && item.label === next[i].label,
            )
              ? prev
              : next,
          );
        })
        .catch(() => {
          if (!cancelled) setTerminals([]);
        });
    };
    load();
    const stopPolling = runVisibleInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      stopPolling();
    };
  }, [enabled]);
  if (!tabs) return terminals;
  const open = new Set(tabs.map((tab) => tab.id));
  return terminals.filter((terminal) => open.has(terminal.id));
}

export function toRunTargets(
  terminals: OpenTerminal[],
  selected: Set<string>,
  hosts: { id: string | number; customFields?: unknown }[],
): RunTarget[] {
  return terminals
    .filter((terminal) => selected.has(terminal.id))
    .map((terminal) => ({
      sessionId: terminal.id,
      host:
        terminal.kind === "local"
          ? null
          : {
              id: terminal.hostId,
              name: terminal.hostName,
              ip: terminal.ip,
              username: terminal.username,
              port: terminal.port,
              customFields: hosts.find(
                (host) => Number(host.id) === terminal.hostId,
              )?.customFields,
            },
    }));
}

const POLL_MS = 1500;
