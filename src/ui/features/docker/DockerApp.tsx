import { StandaloneWindow } from "@/components/standalone-window";
import React from "react";
import { DockerScreen } from "./DockerScreen";
import { toDockerHost, type DockerHostSource } from "./types";

interface DockerAppProps {
  hostId?: string;
}

const DockerApp: React.FC<DockerAppProps> = ({ hostId }) => {
  return (
    <StandaloneWindow hostId={hostId}>
      {(hostConfig) => (
        <DockerScreen
          host={toDockerHost(hostConfig as unknown as DockerHostSource)}
        />
      )}
    </StandaloneWindow>
  );
};

export default DockerApp;
