import React from "react";
import { useTranslation } from "@/app-api";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";
import { getErrorMessage } from "@/lib/error-message";
import { DockerApiError, useDockerApi } from "./docker-api";
import type { DockerContainer } from "./types";

/**
 * The containers of a host, read again while the screen is open. A session
 * the server has dropped is opened again.
 */
export function useContainers({
  sessionId,
  hostId,
  active,
  onSessionGone,
}: {
  sessionId: string | null;
  hostId: number | undefined;
  active: boolean;
  onSessionGone: () => void;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const [containers, setContainers] = React.useState<DockerContainer[]>([]);
  const [loaded, setLoaded] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const signature = React.useRef("");
  React.useEffect(() => {
    setContainers([]);
    setLoaded(false);
    setError(null);
    signature.current = "";
  }, [hostId]);

  const gone = React.useRef(onSessionGone);
  gone.current = onSessionGone;
  const load = React.useCallback(async () => {
    if (!sessionId) return false;
    try {
      const data = await docker.listContainers(sessionId, true);
      const next = JSON.stringify(data);
      const changed = next !== signature.current;
      signature.current = next;
      setContainers(data);
      setError(null);
      setLoaded(true);
      return changed;
    } catch (failure) {
      if (
        failure instanceof DockerApiError &&
        failure.code === "SESSION_GONE"
      ) {
        gone.current();
        return false;
      }
      setError(getErrorMessage(failure, t("docker.listFailed")));
      setLoaded(true);
      throw failure;
    }
  }, [docker, sessionId, t]);

  useAdaptivePolling(
    load,
    { minIntervalMs: 5000, maxIntervalMs: 30000, stablePollsPerStep: 3 },
    active,
  );
  const refresh = React.useCallback(() => void load().catch(() => {}), [load]);
  return { containers, loaded, error, refresh };
}
