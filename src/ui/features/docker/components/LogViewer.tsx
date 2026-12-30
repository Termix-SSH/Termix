import React from "react";
import { useDockerApi } from "../docker-api";
import { LogPane, type LogRequest } from "./LogPane";

/** A container's logs. */
export function LogViewer({
  sessionId,
  containerId,
  containerName,
}: {
  sessionId: string;
  containerId: string;
  containerName: string;
}): React.ReactElement {
  const docker = useDockerApi();
  const load = React.useCallback(
    (options: LogRequest) => docker.logs(sessionId, containerId, options),
    [docker, sessionId, containerId],
  );
  return (
    <LogPane
      key={containerId}
      load={load}
      fileName={`${containerName.replace(/[^a-z0-9]/gi, "_")}_logs.txt`}
      tails={[50, 100, 500, 1000]}
      defaultTail={100}
      timestamps
      failedKey="docker.failedToFetchLogs"
    />
  );
}
