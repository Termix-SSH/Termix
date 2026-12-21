import React from "react";
import { useTranslation } from "@/app-api";
import { FileManager } from "./FilesScreen.tsx";
import { StandaloneWindow } from "@/components/standalone-window";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";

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
    <StandaloneWindow hostId={hostId}>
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
    </StandaloneWindow>
  );
};

export default FileManagerApp;
