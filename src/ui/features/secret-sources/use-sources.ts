import { useCallback, useEffect, useState } from "react";
import { usePluginApi } from "@/app-api";
import { SOURCES_CHANGED_EVENT, type SecretSource } from "./types";

/** The caller's sources and the shared ones. */
export function useSources() {
  const api = usePluginApi();
  const [sources, setSources] = useState<SecretSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    try {
      const { data } = await api.get<{ sources: SecretSource[] }>("/");
      setSources(Array.isArray(data?.sources) ? data.sources : []);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void reload();
    const onChange = () => void reload();
    window.addEventListener(SOURCES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(SOURCES_CHANGED_EVENT, onChange);
  }, [reload]);

  return { sources, loading, failed, reload };
}
