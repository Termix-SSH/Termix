import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getCredentialHealth, getCredentials } from "@/api/credentials-api";
import { credentialsChanged } from "@/lib/change-events";
import { mapCredentials } from "@/sidebar/HostManagerData";
import type { CredentialHealth } from "@/types/credential-health";
import type { Credential } from "@/types/ui-types";

/** Every credential the person can see, read again after a change. */
export function useCredentialList() {
  const { t } = useTranslation();
  const [list, setList] = useState<Credential[]>([]);
  const [health, setHealth] = useState<CredentialHealth>({});
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  // A slow older answer must not replace a newer one.
  const round = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++round.current;
    const current = () => mine === round.current;
    try {
      const next = mapCredentials(await getCredentials());
      if (!current()) return;
      setList(next);
      setFailed(false);
    } catch {
      if (!current()) return;
      setFailed(true);
      toast.error(t("credentials.loadFailed"));
    } finally {
      if (current()) setLoading(false);
    }
    // Extra to the list, so a failure here just shows no marks.
    const marks = await getCredentialHealth().catch(() => null);
    if (current()) setHealth(marks ?? {});
  }, [t]);

  useEffect(() => {
    void reload();
    return credentialsChanged.subscribe(() => void reload());
  }, [reload]);

  return { list, loading, failed, health, reload };
}
