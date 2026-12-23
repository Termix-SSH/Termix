import { StandaloneWindow } from "@/components/standalone-window";
import { SurfaceScope } from "@/components/surface/surface-scope";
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
        // Confirms and pages open over the window, as they do in a tab.
        <SurfaceScope kind="tab" className="h-full">
          <DockerScreen
            host={toDockerHost(hostConfig as unknown as DockerHostSource)}
          />
        </SurfaceScope>
      )}
    </StandaloneWindow>
  );
};

export default DockerApp;
