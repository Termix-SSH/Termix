import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { FullScreenAppWrapper } from "@/components/FullScreenAppWrapper";
import React from "react";
import { useTranslation } from "@/app-api";
import { DockerScreen } from "./DockerScreen";
import { toDockerHost, type DockerHostSource } from "./types";

interface DockerAppProps {
  hostId?: string;
}

const DockerApp: React.FC<DockerAppProps> = ({ hostId }) => {
  const { t } = useTranslation();
  return (
    <FullScreenAppWrapper hostId={hostId}>
      {(hostConfig, phase) => {
        if (phase === "loading") {
          return (
            <div className="relative h-full w-full">
              <ConnectionScreen
                status="connecting"
                message={t("hosts.loadingHost")}
              />
            </div>
          );
        }

        if (!hostConfig) {
          return (
            <div className="relative h-full w-full">
              <ConnectionScreen
                status="error"
                unavailable={{ title: t("hosts.hostNotFound") }}
              />
            </div>
          );
        }

        return (
          <DockerScreen
            host={toDockerHost(hostConfig as unknown as DockerHostSource)}
          />
        );
      }}
    </FullScreenAppWrapper>
  );
};

export default DockerApp;
