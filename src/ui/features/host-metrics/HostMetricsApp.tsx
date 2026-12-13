import { FullScreenAppWrapper } from "@/components/FullScreenAppWrapper";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import React from "react";
import { useTranslation } from "@/app-api";
import { HostMetricsTab } from "./HostMetricsTab";

interface HostMetricsAppProps {
  hostId?: string;
}

const HostMetricsApp: React.FC<HostMetricsAppProps> = ({ hostId }) => {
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
          <HostMetricsTab
            hostConfig={hostConfig}
            title={hostConfig.name || `${hostConfig.username}@${hostConfig.ip}`}
            isVisible={true}
            isTopbarOpen={false}
            embedded={true}
          />
        );
      }}
    </FullScreenAppWrapper>
  );
};

export default HostMetricsApp;
