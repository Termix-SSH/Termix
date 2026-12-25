import { StandaloneWindow } from "@/components/standalone-window";
import React from "react";
import { HostMetricsTab } from "./HostMetricsTab";

interface HostMetricsAppProps {
  hostId?: string;
}

const HostMetricsApp: React.FC<HostMetricsAppProps> = ({ hostId }) => {
  return (
    <StandaloneWindow hostId={hostId}>
      {(hostConfig) => (
        <HostMetricsTab
          hostConfig={hostConfig}
          title={hostConfig.name || `${hostConfig.username}@${hostConfig.ip}`}
          isVisible={true}
        />
      )}
    </StandaloneWindow>
  );
};

export default HostMetricsApp;
