import React from "react";
import { useTranslation } from "@termix-ssh/plugin-sdk/frontend";
import { FileManager } from "./FileManager.tsx";
import { FullScreenAppWrapper, ConnectionScreen } from "@/plugin-host/sdk-ui";

interface FileManagerAppProps {
  hostId?: string;
  initialPath?: string;
}

const FileManagerApp: React.FC<FileManagerAppProps> = ({
  hostId,
  initialPath,
}) => {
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
          <FileManager
            initialHost={hostConfig}
            initialPath={initialPath}
            onClose={() => {}}
          />
        );
      }}
    </FullScreenAppWrapper>
  );
};

export default FileManagerApp;
