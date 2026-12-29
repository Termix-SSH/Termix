import { useState } from "react";
import { shareAllows } from "@/hosts/editor/host-permissions";
import { resolveFilePreviewKind } from "../file-preview-preload";
import type { FileManagerProps } from "../file-manager-types";
import type { FileItem } from "../host-types";
import type { LinkRequest } from "../components/LinkDialog";
import { useFileDocuments } from "../useFileDocuments";
import { useFilesArchive } from "../useFilesArchive";
import { useFilesBookmarks } from "../useFilesBookmarks";
import { useFilesClipboard } from "../useFilesClipboard";
import { useFilesConflicts } from "../useFilesConflicts";
import { useFilesDelete } from "../useFilesDelete";
import { useFilesDesktopDrag } from "../useFilesDesktopDrag";
import { useFilesDirectory } from "../useFilesDirectory";
import { useFilesEdit } from "../useFilesEdit";
import { useFilesLogin } from "../useFilesLogin";
import { useFilesOpenFiles } from "../useFilesOpenFiles";
import { useFilesPaneLink } from "../useFilesPaneLink";
import { useFilesSession } from "../useFilesSession";
import { useFilesState } from "../useFilesState";
import { useFilesTransfers } from "../useFilesTransfers";
import { useFilesWindows } from "../useFilesWindows";
import { useThumbnails } from "../use-thumbnails";
import { useFilesScreenSearch } from "./useFilesScreenSearch";

const FOLLOWABLE = ["code", "text", "markdown", "unknown"];

/** Everything one Files view does, put together for its parts. */
export function useFilesScreen(props: FileManagerProps) {
  const state = useFilesState(props);
  const session = useFilesSession(state);
  const directory = useFilesDirectory(state, session);
  const desktopDrag = useFilesDesktopDrag(state);
  const conflicts = useFilesConflicts(state);
  const transfers = useFilesTransfers(
    conflicts,
    state,
    session,
    directory,
    desktopDrag,
  );
  const clipboard = useFilesClipboard(state, directory, session, conflicts);
  const deletion = useFilesDelete(state, session, directory, transfers);
  const edit = useFilesEdit(state, directory, session);
  const windows = useFilesWindows(state, edit, desktopDrag);
  const archive = useFilesArchive(state, session, directory);
  const login = useFilesLogin(state, session);
  const bookmarks = useFilesBookmarks(state);
  const documents = useFileDocuments(props.tabId);
  const opening = useFilesOpenFiles(
    state,
    bookmarks,
    directory,
    session,
    documents.showDocument,
  );
  const search = useFilesScreenSearch(state, directory, opening);
  const thumbnails = useThumbnails({
    sessionId: state.sshSessionId,
    host: state.currentHost,
    protocol: state.protocol,
    isVisible: state.isVisible,
    isLoading: state.isLoading,
  });
  useFilesPaneLink(props.link, {
    hostId: state.currentHost?.id,
    sessionId: state.sshSessionId,
    isFtp: state.isFtp,
    path: state.currentPath,
    selected: state.selectedFiles,
    uploadLocal: transfers.handleLocalFilesDrop,
    downloadToLocal: transfers.handleRemoteItemsDroppedToLocal,
  });

  const [unfinishedOpen, setUnfinishedOpen] = useState(false);
  const [linkRequest, setLinkRequest] = useState<LinkRequest | null>(null);
  const createLinkTo = (file?: FileItem) =>
    setLinkRequest({
      folder: state.currentPath,
      target: file?.path ?? "",
      name: file ? `${file.name}-link` : "",
    });

  // Links and owners need a connection that runs on the host, not Windows.
  const hostTools = !state.isFtp && !/^\/[A-Za-z]:/.test(state.currentPath);
  // A share below these levels is refused by the server, so don't offer it.
  const canSearch =
    !!state.currentHost && shareAllows(state.currentHost, "view");
  const canChange =
    !!state.currentHost && shareAllows(state.currentHost, "edit");
  const { active } = documents;
  const canFollow =
    canSearch &&
    !!active &&
    FOLLOWABLE.includes(resolveFilePreviewKind(active.name));

  return {
    props,
    state,
    session,
    directory,
    desktopDrag,
    conflicts,
    transfers,
    clipboard,
    deletion,
    edit,
    windows,
    archive,
    login,
    bookmarks,
    documents,
    opening,
    search,
    thumbnails,
    unfinishedOpen,
    setUnfinishedOpen,
    linkRequest,
    setLinkRequest,
    createLinkTo,
    hostTools,
    canSearch,
    canChange,
    canFollow,
  };
}

export type FilesScreenModel = ReturnType<typeof useFilesScreen>;
