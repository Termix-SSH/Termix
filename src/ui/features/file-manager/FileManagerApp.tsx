import React from "react";
import { FileManager } from "./FilesScreen.tsx";
import { StandaloneWindow } from "@/components/standalone-window";

interface FileManagerAppProps {
  hostId?: string;
  initialPath?: string;
}

const FileManagerApp: React.FC<FileManagerAppProps> = ({
  hostId,
  initialPath,
}) => {
  return (
    <StandaloneWindow hostId={hostId}>
      {(hostConfig) => (
        <FileManager
          initialHost={hostConfig}
          initialPath={initialPath}
          onClose={() => {}}
        />
      )}
    </StandaloneWindow>
  );
};

export default FileManagerApp;
