import { useEffect, useRef } from "react";
import type { FilesPaneLink } from "./file-manager-types";
import type { FileItem } from "./host-types";

/** Tells the SFTP page what this Files view shows and has selected. */
export function useFilesPaneLink(
  link: FilesPaneLink | undefined,
  state: {
    hostId: number | undefined;
    sessionId: string | null;
    isFtp: boolean;
    path: string;
    selected: FileItem[];
    uploadLocal: (localPaths: string[], folder?: FileItem) => void;
    downloadToLocal: (remotePaths: string[], localDir: string) => void;
  },
) {
  const actions = useRef(state);
  actions.current = state;
  const onState = link?.onState;
  const { hostId, sessionId, isFtp, path, selected } = state;
  useEffect(() => {
    if (!onState || hostId === undefined) return;
    onState({
      hostId,
      sessionId: isFtp ? null : sessionId,
      path,
      selected,
      uploadLocal: (paths, folder) =>
        actions.current.uploadLocal(paths, folder),
      downloadToLocal: (paths, dir) =>
        actions.current.downloadToLocal(paths, dir),
    });
  }, [onState, hostId, sessionId, isFtp, path, selected]);
}
