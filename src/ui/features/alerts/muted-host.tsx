import { lazy, Suspense, type ComponentType } from "react";
import { useTranslation, type DataResult, type TermixApp } from "@/app-api";
import { BellSlashIcon } from "@/components/icons";
import {
  registerFolderMenuItem,
  type HostBadgeDef,
} from "@/sidebar/host-contributions";
import {
  useMutedHost,
  useMuteRequest,
  type MaintenanceStore,
} from "./maintenance-store";
import { canMute, formatWhen } from "./maintenance-targets";

const MuteDialog = lazy(() =>
  import("./MuteDialog").then((m) => ({ default: m.MuteDialog })),
);

type Host = Parameters<HostBadgeDef["when"]>[0];

/** The "muted" marks on hosts, the menu entries and the dialog they open. */
export function registerMaintenance(
  app: TermixApp,
  store: MaintenanceStore,
  allowed: () => boolean,
): void {
  function useText(hostId: number) {
    const { t, language } = useTranslation();
    const muted = useMutedHost(store, hostId);
    if (!muted) return null;
    const by = t("maintenance.mutedBy", {
      by: muted.by,
      until: formatWhen(muted.until, language),
    });
    return muted.reason ? `${by} | ${muted.reason}` : by;
  }

  function useMark(host: { id: string }): DataResult {
    const { t } = useTranslation();
    const text = useText(Number(host.id));
    if (!text) return null;
    return {
      shape: "badge",
      label: t("maintenance.badge"),
      tooltip: text,
      icon: "BellOff",
      tone: "muted",
    };
  }

  function Notice({ hostId }: { hostId: number }) {
    const text = useText(hostId);
    if (!text) return null;
    return (
      <p className="flex items-center gap-2 text-fg-dim">
        <BellSlashIcon className="size-icon shrink-0" />
        <span className="min-w-0">{text}</span>
      </p>
    );
  }

  function DialogHost() {
    const target = useMuteRequest(store);
    if (!target) return null;
    return (
      <Suspense fallback={null}>
        <MuteDialog store={store} target={target} />
      </Suspense>
    );
  }

  app.registerHostStatusIndicator({
    id: "alerts-muted",
    when: () => true,
    useValue: useMark,
  });

  app.registerHostContextMenuItem({
    id: "alerts-mute",
    titleKey: "maintenance.menu",
    icon: BellSlashIcon,
    when: (host) => allowed() && canMute(host),
    run: (host) => store.open({ hostId: Number(host.id) }),
  });

  app.registerSlotContribution("host-page.notice", {
    actionId: "alerts.muted",
    titleKey: "maintenance.menu",
    kind: "component",
    component: Notice as unknown as ComponentType<Record<string, unknown>>,
  });

  app.registerSlotContribution("shell.overlay", {
    actionId: "alerts.mute",
    titleKey: "maintenance.menu",
    kind: "component",
    component: DialogHost as ComponentType<Record<string, unknown>>,
  });

  // Folder menus are core's own, so the title key is a full one.
  app.onDispose(
    registerFolderMenuItem({
      id: "alerts-mute-folder",
      titleKey: "features.alerts.maintenance.menu",
      icon: BellSlashIcon,
      when: ({ hosts }) =>
        allowed() && (hosts as Host[]).some((host) => canMute(host)),
      run: ({ path }) => store.open({ folder: path }),
    }),
  );
}
