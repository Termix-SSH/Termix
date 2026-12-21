import React from "react";
import { useTranslation } from "@/app-api";
import { ToolbarSelect } from "@/components/panel-layout";
import { useDockerApi } from "../docker-api";
import { LogPane } from "../components/LogPane";

// Radix selects need a value, so "all services" gets its own.
const ALL = "__all";

/** Logs of a whole stack or one of its services. */
export function StackLogs({
  sessionId,
  name,
  services,
  initialService = "",
}: {
  sessionId: string;
  name: string;
  services: string[];
  initialService?: string;
}): React.ReactElement {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const [service, setService] = React.useState(initialService);
  React.useEffect(() => setService(initialService), [initialService]);
  const load = React.useCallback(
    async (options: { tail?: number }) =>
      (
        await docker.stackLogs(sessionId, name, {
          service: service || undefined,
          tail: options.tail,
        })
      ).logs,
    [docker, sessionId, name, service],
  );
  return (
    <LogPane
      key={service}
      load={load}
      fileName={`${name}${service ? `-${service}` : ""}.log`}
      tails={[100, 500, 1000, 3000]}
      defaultTail={500}
      failedKey="docker.stacks.logsFailed"
      start={
        <ToolbarSelect
          value={service || ALL}
          onChange={(value) => setService(value === ALL ? "" : value)}
          label={t("docker.stacks.service")}
          options={[
            { value: ALL, label: t("docker.stacks.allServices") },
            ...services.map((item) => ({ value: item, label: item })),
          ]}
        />
      }
    />
  );
}
