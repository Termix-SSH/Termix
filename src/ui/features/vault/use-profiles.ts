import { useCallback, useEffect, useState } from "react";
import { usePermission, usePluginApi } from "@/app-api";
import { PROFILES_CHANGED_EVENT, type CertificateProfile } from "./types";

/** The caller's profiles and the shared ones. */
export function useProfiles() {
  const api = usePluginApi();
  const canUse = usePermission("use");
  const [profiles, setProfiles] = useState<CertificateProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    if (!canUse) {
      setLoading(false);
      return;
    }
    try {
      const { data } = await api.get<CertificateProfile[]>("/profiles");
      setProfiles(Array.isArray(data) ? data : []);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [api, canUse]);

  useEffect(() => {
    void reload();
    const onChange = () => void reload();
    window.addEventListener(PROFILES_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(PROFILES_CHANGED_EVENT, onChange);
  }, [reload]);

  return { profiles, loading, failed, canUse, reload };
}
