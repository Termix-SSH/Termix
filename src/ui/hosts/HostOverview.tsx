import { ServerIcon } from "@/components/icons";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TabProps } from "@/app-api";
import { CardsLayout } from "@/components/layouts/layouts";
import { CardGrid, type TileSlot } from "@/components/card-grid";
import type { ServerMetrics } from "../../types/host-metrics/metrics";
import { cachedHostStats } from "./host-stats";
import { Card } from "@/components/card";
import { Button } from "@/components/button";
import { Textarea } from "@/components/textarea";
import { ForeignSlot } from "@/components/foreign/ForeignSlot";
import { useActionSlot } from "@/hooks/use-action-slot";
import { usePermissions } from "@/hooks/use-permissions";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { HostLeadingIcon } from "@/sidebar/HostLeadingIcon";
import { useHostStatus, useServerStatus } from "@/lib/ServerStatusContext";
import { useHostActions, hostActionsFor } from "@/sidebar/host-contributions";
import { canEditHost, canShareHost } from "@/hosts/editor/host-permissions";
import { HostShareModal } from "@/features/classic-layout/sidebar/HostShareModal";
import { getRecentActivity } from "@/api/dashboard-api";
import { getHostAccess } from "@/api/rbac-api";
import { getCredentials } from "@/api/credentials-api";
import { mapCredentials } from "@/sidebar/HostManagerData";
import { activityTarget } from "@/lib/activity-types";
import { createPluginApi } from "@/lib/plugin-transport";
import { invalidateHostsAndStatusCaches } from "@/lib/hosts-request-cache";
import { sshHostApi } from "@/main-axios";
import { useAppJobs } from "@/jobs";
import { jobTitle } from "@/jobs/job-text";
import type { Host } from "@/types/ui-types";
import type { AlertItem } from "../../types/alerts/types";
import { toast } from "sonner";

type Container = { name: string; state: string };
function Containers({ hostId, open }: { hostId: number; open: () => void }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<Container[] | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    createPluginApi("docker")
      .get<{ items: Container[] | null }>("/tree", {
        params: { hostId, ...(!refresh && { cached: 1 }) },
        signal: controller.signal,
      })
      .then(({ data }) => setItems(data.items))
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [hostId, refresh]);
  return (
    <Card
      className="h-full"
      title={t("hostsPage.containers")}
      footer={
        <Button variant="link" onClick={open}>
          {t("hostsPage.openDocker")}
        </Button>
      }
    >
      <div className="flex flex-col gap-1">
        {items?.slice(0, 5).map((c) => (
          <div className="flex justify-between gap-2" key={c.name}>
            <span className="truncate">{c.name}</span>
            <span className="text-fg-dim">{c.state}</span>
          </div>
        ))}
        {items?.length === 0 && (
          <span className="text-fg-dim">{t("hostsPage.noContainers")}</span>
        )}
        {!items && (
          <Button
            className="self-start"
            busy={busy}
            onClick={() => setRefresh((n) => n + 1)}
          >
            {t("hostsPage.showContainers")}
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Every Overview card is the same size until S19 lets people shape it. */
const OVERVIEW_CARD = { w: 4, h: 300 };

function overviewSlots(ids: string[]): TileSlot[] {
  const perRow = 12 / OVERVIEW_CARD.w;
  return ids.map((id, index) => ({
    id,
    x: (index % perRow) * OVERVIEW_CARD.w,
    y: Math.floor(index / perRow),
    w: OVERVIEW_CARD.w,
    h: OVERVIEW_CARD.h,
  }));
}

function HostCards({ host }: { host: Host }) {
  const { t } = useTranslation();
  const { hosts, tabs } = useShellController();
  const id = Number(host.id);
  const [sample, setSample] = useState(() => cachedHostStats(id));
  const { has } = usePermissions();
  const mayReadMetrics = has("host-metrics.use");
  useEffect(() => {
    if (!mayReadMetrics) return;
    let live = true;
    void createPluginApi("host-metrics")
      .get<ServerMetrics | null>(`/metrics/${id}`)
      .then(({ data }) => {
        if (live) setSample(data);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, mayReadMetrics]);
  const keyChanged =
    useServerStatus().statuses.get(id)?.reason === "host_key_changed";
  const status = useHostStatus(id, host.statusCheckEnabled);
  const actions = hostActionsFor(useHostActions(), host);
  const [share, setShare] = useState(false);
  const [access, setAccess] = useState<string[]>([]);
  const [credential, setCredential] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [activity, setActivity] = useState<{ title: string; at: string }[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const tiles = useActionSlot("host-page.tiles", { host, hostId: id }).filter(
    (item) =>
      item.kind === "component" && item.component && item.pluginId !== "docker",
  );
  const [live, setLive] = useState(false);
  // Only tiles known to read saved data draw at once; the rest may reach the host.
  const liveTiles = tiles.filter((tile) => tile.pluginId !== "tunnels");
  const jobs = useAppJobs().filter((job) => job.hostIds.includes(id));
  const mayShare = canShareHost(host);
  useEffect(() => {
    let live = true;
    if (mayShare && !share)
      void getHostAccess(id, host.syncId)
        .then((data) => {
          if (live)
            setAccess(
              data.accessList.map(
                (r) => r.username || r.roleDisplayName || r.roleName || "",
              ),
            );
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, host.syncId, mayShare, share]);
  useEffect(() => {
    let live = true;
    if (host.credentialId)
      void getCredentials()
        .then((data) => {
          if (live)
            setCredential(
              mapCredentials(data).find((c) => c.id === host.credentialId)
                ?.name || "",
            );
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [host.credentialId]);
  useEffect(() => {
    let live = true;
    void getRecentActivity(100)
      .then((data) => {
        if (live)
          setActivity(
            data
              .filter((a) => Number(a.hostId) === id)
              .map((a) => ({
                at: a.timestamp,
                title: t(activityTarget(a.type)?.labelKey || a.type),
              })),
          );
      })
      .catch(() => {});
    if (has("alerts.use"))
      void createPluginApi("alerts")
        .get<{ items: AlertItem[] }>("/items", { params: { limit: 50 } })
        .then(({ data }) => {
          if (live)
            setAlerts(
              data.items.filter((a) => Number(a.context?.hostId) === id),
            );
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, t, has]);
  const recent = [
    ...activity,
    ...jobs.map((j) => ({ at: j.startedAt, title: jobTitle(t, j) })),
    ...alerts.map((a) => ({ at: a.createdAt, title: a.title })),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 10);
  const save = async () => {
    if (saving || draft === null) return;
    setSaving(true);
    try {
      await sshHostApi.patch(`/db/host/${id}/notes`, { notes: draft });
      invalidateHostsAndStatusCaches();
      await hosts.reload();
      setDraft(null);
    } catch {
      toast.error(t("hostsPage.saveFailed"));
    } finally {
      setSaving(false);
    }
  };
  const details = [
    [t("hostsPage.address"), host.ip + ":" + host.port],
    [t("hostsPage.user"), host.username],
    [t("hostsPage.credential"), credential],
    [
      t("hostsPage.jump"),
      host.jumpHosts
        ?.map(
          (j) => hosts.list.find((h) => h.id === j.hostId)?.name || j.hostId,
        )
        .join(", "),
    ],
    [t("hostsPage.tags"), host.tags?.join(", ")],
    [t("hostsPage.shared"), access.join(", ")],
    [t("hostsPage.owner"), host.ownerUsername],
    [
      t("hostsPage.access"),
      host.permissionLevel &&
        t("hosts.sharing.levels." + host.permissionLevel + ".label"),
    ],
  ];
  const cards = new Map<string, ReactNode>();
  if (actions.some((a) => a.tabType === "docker"))
    cards.set(
      "containers",
      <Containers hostId={id} open={() => tabs.open(host, "docker")} />,
    );
  cards.set(
    "activity",
    <Card className="h-full" title={t("hostsPage.activity")}>
      {recent.length ? (
        <div className="flex flex-col gap-1">
          {recent.map((a, i) => (
            <div key={i} className="flex justify-between gap-2">
              <span className="truncate">{a.title}</span>
              <time className="shrink-0 text-fg-dim" dateTime={a.at}>
                {new Date(a.at).toLocaleString()}
              </time>
            </div>
          ))}
        </div>
      ) : (
        <span className="text-fg-dim">{t("dashboard.noRecentActivity")}</span>
      )}
    </Card>,
  );
  cards.set(
    "details",
    <Card className="h-full" title={t("hostsPage.details")}>
      <dl className="flex flex-col gap-1">
        {details
          .filter(([, v]) => v)
          .map(([label, v]) => (
            <div key={label} className="flex justify-between gap-2">
              <dt className="text-fg-dim">{label}</dt>
              <dd className="min-w-0 truncate text-right">{v}</dd>
            </div>
          ))}
      </dl>
    </Card>,
  );
  cards.set(
    "notes",
    <Card
      className="h-full"
      title={t("hostsPage.notes")}
      actions={
        draft === null && !host.sharedCopy && canEditHost(host) ? (
          <Button variant="ghost" onClick={() => setDraft(host.notes || "")}>
            {t("common.edit")}
          </Button>
        ) : undefined
      }
      footer={
        draft === null ? undefined : (
          <>
            <Button disabled={saving} onClick={() => setDraft(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" busy={saving} onClick={() => void save()}>
              {t("common.save")}
            </Button>
          </>
        )
      }
    >
      {draft === null ? (
        <p className="whitespace-pre-wrap">{host.notes}</p>
      ) : (
        <Textarea
          className="min-h-0 flex-1"
          aria-label={t("hostsPage.notes")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      )}
    </Card>,
  );
  if (liveTiles.length > 0 && !live)
    cards.set(
      "live",
      <Card className="h-full" title={t("hostsPage.liveCards")}>
        <div className="flex flex-col items-start gap-2">
          <p className="text-fg-dim">{t("hostsPage.liveCardsHint")}</p>
          <Button onClick={() => setLive(true)}>
            {t("hostsPage.showLiveCards")}
          </Button>
        </div>
      </Card>,
    );
  for (const tile of tiles) {
    if (!live && liveTiles.includes(tile)) continue;
    cards.set(
      `tile:${tile.actionId}`,
      <Card className="h-full" flush title={t(tile.titleKey)}>
        <ForeignSlot
          of={tile.component}
          props={{ hostId: id, host, isVisible: true }}
        />
      </Card>,
    );
  }
  const cardIds = [...cards.keys()].join(",");
  const slots = useMemo(
    () => overviewSlots(cardIds ? cardIds.split(",") : []),
    [cardIds],
  );
  return (
    <CardsLayout
      actions={
        <>
          <HostLeadingIcon
            host={host}
            fallback={<ServerIcon className="size-icon shrink-0" />}
          />
          <strong>{host.name || host.ip}</strong>
          <span>
            {[
              keyChanged
                ? t("hostKey.keyChangedWarning")
                : t("hostsPage." + (status || "unknown")),
              sample?.uptime?.formatted,
              sample?.system?.os,
              sample?.cpu.load &&
                t("hostsPage.load", { load: sample.cpu.load.join(" ") }),
            ]
              .filter(Boolean)
              .join(" | ")}
          </span>
          {host.lock && (
            <span>
              {[host.lock.pluginName, host.lock.note]
                .filter(Boolean)
                .join(" | ")}
            </span>
          )}
        </>
      }
      end={
        mayShare && (
          <Button onClick={() => setShare(true)}>{t("hosts.shareHost")}</Button>
        )
      }
    >
      <CardGrid
        slots={slots}
        editMode={false}
        renderCard={(cardId) => cards.get(cardId) ?? null}
        cardLabel={(cardId) => cardId}
        onChange={() => {}}
      />
      {share && (
        <HostShareModal host={host} open onClose={() => setShare(false)} />
      )}
    </CardsLayout>
  );
}

export function HostOverview({ host: tabHost, isVisible }: TabProps) {
  const { hosts } = useShellController();
  const host = hosts.list.find((h) => h.id === String(tabHost?.id));
  return isVisible && host ? <HostCards key={host.id} host={host} /> : null;
}
