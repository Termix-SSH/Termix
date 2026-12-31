import { hostsChanged } from "@/lib/change-events";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Host, HostFolder } from "@/types/ui-types";
import { getSSHFolders } from "@/api/credentials-api";
import { getSSHHosts } from "@/api/ssh-host-management-api";
import { invalidateHostsAndStatusCaches } from "@/api/hosts-request-cache";
import { userEventsClient } from "@/api/user-events";
import { sshHostToHost } from "@/sidebar/HostManagerData";
import { buildHostTree } from "@/sidebar/build-host-tree";
import { setShellHosts } from "@/registry/shell-bridge";
import { setHostColors } from "@/sidebar/host-colors";
import { setCarefulHosts } from "@/lib/careful-hosts";

/** The saved hosts and their folder tree, kept fresh on change events. */
export function useHostList() {
  const [tree, setTree] = useState<HostFolder | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [list, setList] = useState<Host[]>([]);
  const listRef = useRef(list);
  listRef.current = list;

  // Reloads can overlap; only the newest one may write.
  const requestRef = useRef(0);

  const reload = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const [raw, folders] = await Promise.all([
        getSSHHosts(),
        getSSHFolders().catch(() => []),
      ]);
      if (request !== requestRef.current) return;
      const converted = raw.map(sshHostToHost);
      setList(converted);
      setHostColors(raw, folders);
      setCarefulHosts(raw);
      const folderMeta = new Map<
        string,
        {
          color?: string;
          icon?: string;
          credentialId?: number | null;
          sortOrder?: number | null;
          localOnly?: boolean;
        }
      >();
      for (const f of folders) {
        folderMeta.set(f.name, {
          color: f.color ?? undefined,
          icon: f.icon ?? undefined,
          credentialId: f.credentialId ?? null,
          sortOrder: f.sortOrder ?? null,
          localOnly: !!f.localOnly,
        });
      }
      setTree(buildHostTree(raw, folderMeta));
    } catch {
      // Keep empty state on error
    } finally {
      if (request === requestRef.current) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    const onHostsChanged = () => {
      void reload();
    };
    const leave = hostsChanged.subscribe(onHostsChanged);
    // The server changed hosts by itself, like a source that synced or
    // somebody who shared one.
    const onServerChange = () => {
      invalidateHostsAndStatusCaches();
      hostsChanged.notify();
    };
    const events = userEventsClient();
    const off = events.on("hosts-changed", onServerChange);
    // A change made while the stream was down was not heard.
    let missed = false;
    const offStatus = events.onStatus((up) => {
      if (up && missed) onServerChange();
      missed = !up;
    });
    return () => {
      off();
      offStatus();
      leave();
    };
  }, [reload]);

  useEffect(() => {
    setShellHosts(list, loaded);
  }, [list, loaded]);

  return { list, listRef, tree, loading, loaded, reload };
}
