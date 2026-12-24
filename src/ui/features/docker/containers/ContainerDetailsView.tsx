import "@/i18n/parts/docker-details";
import React from "react";
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Card } from "@/components/card";
import { Facts, type Fact } from "@/components/facts";
import { ErrorLine } from "@/components/form-row";
import {
  ContainerIcon,
  DatabaseIcon,
  GlobeIcon,
  KeyIcon,
  TagIcon,
} from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { getErrorMessage } from "@/lib/error-message";
import { formatDateTime } from "@/lib/format";
import { useDockerApi } from "../docker-api";
import type { ContainerDetails } from "../types";
import { commandLine, publishedPorts, splitEnv } from "./container-details";

/** Docker writes year 1 for a container that never started. */
const when = (value: string | undefined) =>
  value && !value.startsWith("0001-") ? formatDateTime(value) : "";

/** A value that wraps, so a long path or command can be read in full. */
const long = (value: string) => (
  <span className="block py-1 whitespace-normal break-all select-text">
    {value}
  </span>
);

/** What a container was made with: image, ports, volumes, networks, env. */
export function ContainerDetailsView({
  sessionId,
  containerId,
  containerState,
}: {
  sessionId: string;
  containerId: string;
  /** A start or stop changes the times and addresses. */
  containerState: string;
}): React.ReactElement {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const [details, setDetails] = React.useState<ContainerDetails | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [showEnv, setShowEnv] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    docker
      .containerDetails(sessionId, containerId)
      .then((found) => {
        if (cancelled) return;
        setDetails(found);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(getErrorMessage(err, t("docker.details.failed")));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [docker, sessionId, containerId, containerState, t]);

  if (!details) {
    return error ? (
      <div className="p-3">
        <ErrorLine>{error}</ErrorLine>
      </div>
    ) : (
      <LoadingState label={t("docker.details.loading")} />
    );
  }

  const { Config: config = {}, State: state, HostConfig: host } = details;
  const text = (label: string, value: string | undefined, mono = false) =>
    value ? [{ label, value: mono ? long(value) : value, mono }] : [];
  const general: Fact[] = [
    ...text(t("docker.image"), config.Image, true),
    ...text(t("docker.id"), details.Id?.slice(0, 12), true),
    ...text(
      t("docker.create.command"),
      commandLine([...(config.Entrypoint ?? []), ...(config.Cmd ?? [])]),
      true,
    ),
    ...text(t("docker.create.user"), config.User, true),
    ...text(t("docker.details.folder"), config.WorkingDir, true),
    ...text(t("docker.resources.created"), when(details.Created)),
    ...text(t("docker.details.started"), when(state?.StartedAt)),
    ...text(
      t("docker.details.stopped"),
      state?.Running ? "" : when(state?.FinishedAt),
    ),
    ...(state && !state.Running && when(state.FinishedAt)
      ? text(t("docker.details.exitCode"), String(state.ExitCode ?? 0))
      : []),
    ...text(
      t("docker.details.restarts"),
      details.RestartCount ? String(details.RestartCount) : "",
    ),
    ...text(t("docker.details.problem"), state?.Error),
  ];
  const ports = publishedPorts(details).map((port, index): Fact => ({
    key: `${index}`,
    label: `${port.container}/${port.protocol}`,
    value: `${port.ip ? `${port.ip}:` : ""}${port.host || t("docker.details.randomPort")}`,
    mono: true,
  }));
  const mounts = (details.Mounts ?? []).map((mount, index): Fact => ({
    key: `${index}`,
    label: (
      <span className="font-mono" title={mount.Destination}>
        {mount.Destination}
      </span>
    ),
    value: long(
      `${mount.Type === "volume" ? mount.Name : mount.Source || mount.Type}${
        mount.RW === false ? ` (${t("docker.create.readOnly")})` : ""
      }`,
    ),
    mono: true,
  }));
  const networks = Object.entries(details.NetworkSettings?.Networks ?? {}).map(
    ([name, network]): Fact => ({
      label: name,
      value:
        [network?.IPAddress, network?.GlobalIPv6Address]
          .filter(Boolean)
          .join(", ") || host?.NetworkMode,
      mono: true,
    }),
  );
  const env = splitEnv(config.Env).map((item, index): Fact => ({
    key: `${index}`,
    label: (
      <span className="font-mono" title={item.key}>
        {item.key}
      </span>
    ),
    value: showEnv ? long(item.value) : "••••••••",
    mono: true,
  }));
  const labels = Object.entries(config.Labels ?? {}).map(([key, value]) => ({
    key,
    label: (
      <span className="font-mono" title={key}>
        {key}
      </span>
    ),
    value: long(value),
    mono: true,
  }));

  const card = (
    title: string,
    icon: React.ReactNode,
    facts: Fact[],
    actions?: React.ReactNode,
  ) =>
    facts.length > 0 && (
      <Card title={title} icon={icon} actions={actions} flush scroll={false}>
        <Facts facts={facts} />
      </Card>
    );

  return (
    <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="flex flex-col gap-3">
        {card(t("docker.create.container"), <ContainerIcon />, general)}
        {card(t("docker.ports"), <GlobeIcon />, ports)}
        {card(t("docker.resources.volume.title"), <DatabaseIcon />, mounts)}
        {card(t("docker.resources.network.title"), <GlobeIcon />, networks)}
        {card(
          t("docker.create.environment"),
          <KeyIcon />,
          env,
          // Variables often hold passwords, so their values wait for a click.
          <Button
            variant="ghost"
            aria-pressed={showEnv}
            onClick={() => setShowEnv(!showEnv)}
          >
            {t(
              showEnv
                ? "docker.details.hideValues"
                : "docker.details.showValues",
            )}
          </Button>,
        )}
        {card(t("docker.create.labels"), <TagIcon />, labels)}
      </div>
    </div>
  );
}
