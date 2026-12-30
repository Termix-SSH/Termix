import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import { getSSHHosts } from "@/api/ssh-host-management-api";
import type { SSHHostWithStatus } from "@/api/types";
import { hostsChanged } from "@/lib/change-events";

/** The saved hosts, for the tag list, smart folders and plugin dialogs. */
export function usePanelHosts() {
  const { t } = useTranslation();
  const [hosts, setHosts] = useState<SSHHostWithStatus[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const loaded = await getSSHHosts();
    // A slower, older read must not replace a newer one.
    if (mine === latest.current) setHosts(loaded);
  }, []);

  useEffect(() => {
    // The tree says when the hosts cannot be read; the last list stays.
    const reload = () => void load().catch(() => {});
    reload();
    return hostsChanged.subscribe(reload);
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
      hostsChanged.notify();
    } catch {
      toast.error(t("hosts.failedToRefreshHosts"));
    } finally {
      setRefreshing(false);
    }
  };

  return { hosts, setHosts, refreshing, refresh };
}
