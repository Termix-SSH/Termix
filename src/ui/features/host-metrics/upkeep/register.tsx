import { useSyncExternalStore } from "react";
import type { PluginHostRecord, TermixApp } from "@/app-api";
import { useHosts } from "@/app-api";
import { DownloadIcon, StopIcon, SyncIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import { createListeners } from "@/lib/listeners";
import type { UpkeepAction } from "../../../../types/host-metrics/upkeep.js";
import { createUpkeepApi } from "./upkeep-api";
import { canMaintain } from "./upkeep-hosts";

const UpdatesView = lazyPart(() =>
  import("./UpdatesView").then((m) => m.UpdatesView),
);
const RunView = lazyPart(() => import("./RunView").then((m) => m.RunView));
const PowerDialog = lazyPart(() =>
  import("./PowerDialog").then((m) => m.PowerDialog),
);

type Open =
  { kind: UpkeepAction; hostIds: number[] } | { kind: "run"; runId: string };

const ITEMS = [
  { kind: "updates", actionId: "host-metrics.updates", icon: DownloadIcon },
  { kind: "restart", actionId: "host-metrics.restart", icon: SyncIcon },
  { kind: "shutdown", actionId: "host-metrics.shutdown", icon: StopIcon },
] as const;

/** Install updates, restart and shut down, for one host or the picked ones. */
export function registerUpkeep(app: TermixApp): void {
  const api = createUpkeepApi(app.api);
  let open: Open | null = null;
  const listeners = createListeners();
  const show = (next: Open | null) => {
    open = next;
    listeners.emit();
  };

  function Overlay() {
    const now = useSyncExternalStore(listeners.subscribe, () => open);
    const { hosts } = useHosts();
    if (!now) return null;
    const close = () => show(null);
    if (now.kind === "run") {
      return (
        <RunView
          key={now.runId}
          api={api}
          runId={now.runId}
          onAgain={(kind, hostIds) => show({ kind, hostIds })}
          onClose={close}
        />
      );
    }
    const wanted = new Set(now.hostIds);
    const named = hosts
      .filter((host) => wanted.has(Number(host.id)) && canMaintain(host))
      .map((host) => ({ id: Number(host.id), name: host.name || host.ip }));
    if (named.length === 0) return null;
    return now.kind === "updates" ? (
      <UpdatesView
        api={api}
        hosts={named}
        onStarted={(runId) => show({ kind: "run", runId })}
        onClose={close}
      />
    ) : (
      <PowerDialog api={api} action={now.kind} hosts={named} onClose={close} />
    );
  }

  for (const { kind, actionId, icon } of ITEMS) {
    app.registerAction(
      actionId,
      (ids: (string | number)[]) => {
        if (Array.isArray(ids) && ids.length)
          show({ kind, hostIds: ids.map(Number) });
      },
      { permission: "use" },
    );
    app.registerHostContextMenuItem({
      id: actionId,
      titleKey: `upkeep.menu.${kind}`,
      icon,
      when: canMaintain,
      run: (host) => show({ kind, hostIds: [Number(host.id)] }),
    });
    app.registerSlotContribution("hosts.selectionActions", {
      actionId,
      titleKey: `upkeep.menu.${kind}`,
      icon,
      when: ({ hosts }) =>
        Array.isArray(hosts) && (hosts as PluginHostRecord[]).some(canMaintain),
    });
  }

  // The job in the bottom bar opens its run.
  app.registerAction(
    "host-metrics.upkeepRun",
    (data: { runId?: unknown }) => {
      if (typeof data?.runId === "string")
        show({ kind: "run", runId: data.runId });
    },
    { permission: "use" },
  );
  app.registerSlotContribution("shell.overlay", {
    actionId: "host-metrics.upkeepRun",
    titleKey: "upkeep.menu.updates",
    kind: "component",
    component: Overlay as never,
  });
}
