import { runVisibleInterval } from "@/lib/visible-interval";
import { useEffect, useState } from "react";
import { invokeAction, useShell, useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { ListRow } from "@/components/list";
import type { RunTarget } from "./use-snippet-runner";

export interface OpenTerminal {
  id: string;
  kind?: "local";
  label?: string;
  hostName?: string;
  ip?: string;
  username?: string;
  port?: number;
  hostId?: number | null;
}

const POLL_MS = 1500;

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

/** Pick terminals to run in; with none picked a snippet runs in the active one. */
export function TargetTerminals({
  terminals,
  selected,
  onChange,
}: {
  terminals: OpenTerminal[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const { t } = useTranslation();
  if (terminals.length === 0) return null;

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-small text-fg-dim">
          {t("targetTerminalsHint")}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange(new Set(terminals.map((item) => item.id)))}
        >
          {t("selectAll")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onChange(new Set())}>
          {t("selectNone")}
        </Button>
      </div>
      <div
        role="group"
        aria-label={t("targetTerminals")}
        className="flex max-h-list flex-col overflow-y-auto"
      >
        {terminals.map((terminal) => {
          const checked = selected.has(terminal.id);
          return (
            <ListRow
              key={terminal.id}
              selected={checked}
              onSelect={() => toggle(terminal.id)}
              icon={<Checkbox checked={checked} tabIndex={-1} aria-hidden />}
              title={terminal.label || terminal.hostName || terminal.id}
              detail={terminal.kind === "local" ? undefined : terminal.ip}
            />
          );
        })}
      </div>
    </div>
  );
}
