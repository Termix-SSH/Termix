import { useEffect, useState } from "react";
import { getHostTemplates } from "@/api/host-templates-api";
import {
  credentialsChanged,
  hostsChanged,
  hostTemplatesChanged,
} from "@/lib/change-events";
import { SYNC_CHANGED_EVENT } from "@/lib/sync-events";
import type { HostTemplate } from "@/types/host-templates";

/** The user's host templates, reloaded when they or what they link to change. */
export function useHostTemplates(): HostTemplate[] {
  const [templates, setTemplates] = useState<HostTemplate[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getHostTemplates()
        .then((list) => {
          if (!cancelled) setTemplates(Array.isArray(list) ? list : []);
        })
        .catch(() => {});
    };
    load();
    const leave = [
      hostTemplatesChanged.subscribe(load),
      hostsChanged.subscribe(load),
      credentialsChanged.subscribe(load),
    ];
    window.addEventListener(SYNC_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      leave.forEach((off) => off());
      window.removeEventListener(SYNC_CHANGED_EVENT, load);
    };
  }, []);
  return templates;
}
