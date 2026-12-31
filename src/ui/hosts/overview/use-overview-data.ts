import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ServerMetrics } from "../../../types/host-metrics/metrics";
import type { AlertItem } from "../../../types/alerts/types";
import { cachedHostStats, useHostStats } from "../host-stats";
import { usePermissions } from "@/hooks/use-permissions";
import { createPluginApi } from "@/api/plugin-transport";
import { getRecentActivity } from "@/api/dashboard-api";
import { getHostAccess } from "@/api/rbac-api";
import { getSourceOfHost } from "@/api/host-sources-api";
import { getCredentials } from "@/api/credentials-api";
import { mapCredentials } from "@/sidebar/HostManagerData";
import { activityTarget } from "@/registry/activity-types";
import { canShareHost } from "@/hosts/editor/host-permissions";
import { useAppJobs } from "@/jobs";
import { jobTitle } from "@/jobs/job-text";
import type { HostSourceLink } from "@/types/host-sources";
import type { Host } from "@/types/ui-types";

export interface OverviewEvent {
  title: string;
  at: string;
}

/** The status card has a line for these. */
const NEEDS = ["updates"];
const READ_TRIES = 12;
const READ_RETRY_MS = 5000;

/** The latest stats sample for a host: the live store first, then one read. */
export function useOverviewSample(
  id: number,
  isVisible = true,
): ServerMetrics | null {
  const live = useHostStats(isVisible ? id : null, NEEDS);
  const [read, setRead] = useState(() => cachedHostStats(id));
  const mayRead = usePermissions().has("host-metrics.use");
  useEffect(() => {
    if (!mayRead) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    // A host nobody watched has no sample until its live cards start one.
    const load = () =>
      void createPluginApi("host-metrics")
        .get<ServerMetrics | null>(`/metrics/${id}`)
        .then(({ data }) => {
          if (active) setRead(data);
          return !!data;
        })
        .catch(() => false)
        .then((got) => {
          if (active && !got && ++tries < READ_TRIES)
            timer = setTimeout(load, READ_RETRY_MS);
        });
    load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, mayRead]);
  // The live summary leaves out facts like the system, so keep them from the read.
  if (!live || !read) return live ?? read;
  return {
    ...read,
    ...live,
    system: live.system ?? read.system,
    uptime: live.uptime ?? read.uptime,
    updates: live.updates ?? read.updates,
  };
}

/** Who the host is shared with, its credential name and its recent events. */
export function useOverviewData(host: Host, shareOpen: boolean) {
  const { t } = useTranslation();
  const id = Number(host.id);
  const { has } = usePermissions();
  const mayShare = canShareHost(host);
  const [access, setAccess] = useState<string[]>([]);
  const [credential, setCredential] = useState("");
  const [activity, setActivity] = useState<OverviewEvent[] | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [source, setSource] = useState<HostSourceLink | null>(null);
  const jobs = useAppJobs().filter((job) => job.hostIds.includes(id));

  useEffect(() => {
    let active = true;
    // Sources are the owner's.
    if (!host.isShared)
      void getSourceOfHost(id)
        .then((next) => {
          if (active) setSource(next);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [id, host.isShared]);

  useEffect(() => {
    let active = true;
    if (mayShare && !shareOpen)
      void getHostAccess(id, host.syncId)
        .then((data) => {
          if (active)
            setAccess(
              data.accessList.map(
                (r) => r.username || r.roleDisplayName || r.roleName || "",
              ),
            );
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [id, host.syncId, mayShare, shareOpen]);

  useEffect(() => {
    let active = true;
    if (host.credentialId)
      void getCredentials()
        .then((data) => {
          if (active)
            setCredential(
              mapCredentials(data).find((c) => c.id === host.credentialId)
                ?.name || "",
            );
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [host.credentialId]);

  useEffect(() => {
    let active = true;
    void getRecentActivity(100)
      .then((data) => {
        if (active)
          setActivity(
            data
              .filter((a) => Number(a.hostId) === id)
              .map((a) => ({
                at: a.timestamp,
                title: t(activityTarget(a.type)?.labelKey || a.type),
              })),
          );
      })
      .catch(() => {
        if (active) setActivity([]);
      });
    if (has("alerts.use"))
      void createPluginApi("alerts")
        .get<{ items: AlertItem[] }>("/items", { params: { limit: 50 } })
        .then(({ data }) => {
          if (active)
            setAlerts(
              data.items.filter((a) => Number(a.context?.hostId) === id),
            );
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [id, t, has]);

  const recent: OverviewEvent[] | null =
    activity &&
    [
      ...activity,
      ...jobs.map((j) => ({ at: j.startedAt, title: jobTitle(t, j) })),
      ...alerts.map((a) => ({ at: a.createdAt, title: a.title })),
    ]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, 10);

  return { access, credential, recent, mayShare, source };
}
