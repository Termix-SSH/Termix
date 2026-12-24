import { createContext, useContext } from "react";
import { useAdaptivePolling } from "@/hooks/use-adaptive-polling";

/** False while the Docker tab is behind another one. */
export const DockerVisibleContext = createContext(true);

/** Polls the host, but only while the Docker tab is the one in front. */
export function useDockerPolling(
  poll: Parameters<typeof useAdaptivePolling>[0],
  policy: Parameters<typeof useAdaptivePolling>[1],
  enabled = true,
): void {
  const visible = useContext(DockerVisibleContext);
  useAdaptivePolling(poll, policy, enabled && visible);
}
