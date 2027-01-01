import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  deleteHostSource,
  getHostSources,
  getHostSourceTypes,
  hostSourceError,
  syncHostSource,
} from "@/api/host-sources-api";
import { useConfirm } from "@/components/surface/surface-hooks";
import { loadLaterEnglish } from "@/i18n/i18n";
import { useAppJobs } from "@/jobs";
import type { HostSourceInfo, SourceTypeInfo } from "@/types/host-sources";

/** The sources and their types, read again as syncs run. */
export function useHostSources() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [types, setTypes] = useState<SourceTypeInfo[]>([]);
  const [data, setData] = useState<{
    linked: boolean;
    sources: HostSourceInfo[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [staleReads, setStaleReads] = useState(0);
  // A slow earlier answer must not replace a newer one.
  const loads = useRef(0);
  const loaded = useRef(false);

  const load = useCallback(async () => {
    const mine = ++loads.current;
    try {
      const [nextTypes, next] = await Promise.all([
        getHostSourceTypes(),
        getHostSources(),
        // The server names the types and their fields.
        loadLaterEnglish(),
      ]);
      if (mine !== loads.current) return;
      loaded.current = true;
      setTypes(nextTypes);
      setData(next);
      setFailed(false);
    } catch {
      if (mine !== loads.current) return;
      setFailed(true);
      if (loaded.current) setStaleReads((count) => count + 1);
    }
  }, []);

  // A table with rows has no room for an error of its own.
  useEffect(() => {
    if (staleReads) toast.error(t("hostSources.loadFailed"));
  }, [staleReads, t]);

  // A sync is a job, so the list follows them.
  const jobs = useAppJobs()
    .filter((job) => job.kind === "host-source")
    .map((job) => `${job.id}:${job.state}`)
    .join();
  useEffect(() => void load(), [load, jobs]);

  const sync = async (source: HostSourceInfo) => {
    try {
      await syncHostSource(source.id);
    } catch (error) {
      const { message } = hostSourceError(error);
      toast.error(
        message
          ? t(message.key, message.params)
          : t("hostSources.syncFailed", { name: source.name }),
      );
    }
    await load();
  };

  const remove = async (source: HostSourceInfo) => {
    const ok = await confirm({
      title: t("hostSources.removeConfirm", { name: source.name }),
      description: t("hostSources.removeHint"),
      confirmLabel: t("common.remove"),
    });
    if (!ok) return;
    try {
      await deleteHostSource(source.id);
    } catch {
      toast.error(t("hostSources.removeFailed", { name: source.name }));
    }
    await load();
  };

  return { types, data, failed, load, sync, remove };
}
