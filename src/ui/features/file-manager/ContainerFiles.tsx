import { useMemo } from "react";
import { FileManager } from "./FilesScreen.tsx";
import type { SSHHost } from "./host-types";

export interface ContainerFilesProps {
  /** The open Docker session the files are read through. */
  dockerSessionId: string;
  kind: "container" | "volume" | "image";
  /** Container id, volume name or image reference. */
  target: string;
  /** Shown while connecting. */
  name: string;
  hostAddress?: string;
  isVisible?: boolean;
}

/** The Files screen on a container, a volume or an image. */
export function ContainerFiles({
  dockerSessionId,
  kind,
  target,
  name,
  hostAddress,
  isVisible,
}: ContainerFilesProps) {
  const host = useMemo(
    () =>
      ({
        id: 0,
        quickConnectId: `container:${dockerSessionId}:${kind}:${target}`,
        name,
        ip: hostAddress ?? "",
        port: 0,
        username: "",
        // The Docker session is on this server, never a linked one.
        connectionOrigin: "local",
        pluginSettings: {},
        quickConnectLogin: {
          protocol: "container",
          fields: { dockerSessionId, kind, target },
        },
      }) as unknown as SSHHost,
    [dockerSessionId, kind, target, name, hostAddress],
  );

  return (
    <FileManager
      key={host.quickConnectId}
      initialHost={host}
      isVisible={isVisible}
      compact
    />
  );
}
