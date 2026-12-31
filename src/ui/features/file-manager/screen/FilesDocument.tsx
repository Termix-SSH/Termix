import { lazy, Suspense } from "react";
import { Button } from "@/components/button";
import { ArrowLeftIcon, XIcon } from "@/components/icons";
import { LoadingState } from "@/components/loading-state";
import { ActionRow, Pane } from "@/components/pane";
import { FileDocument } from "../components/FileDocument";
import type { FileItem, SSHHost } from "../host-types";
import { OpenFilesSelect } from "./OpenFilesSelect";
import type { FilesScreenModel } from "./useFilesScreen";

const FollowView = lazy(() => import("../components/FollowView"));
const HexView = lazy(() => import("../components/HexView"));

/** The row above an open file: back, follow, its path and close. */
export function DocumentHeader({
  screen,
  file,
}: {
  screen: FilesScreenModel;
  file: FileItem;
}) {
  const { t } = screen.state;
  const { view, showDocument, closeDocument } = screen.documents;
  return (
    <ActionRow
      className="max-sm:h-auto max-sm:min-h-action-row max-sm:flex-wrap max-sm:py-1"
      end={
        <>
          <OpenFilesSelect screen={screen} />
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("common.close")}
            onClick={() => void closeDocument()}
          >
            <XIcon />
          </Button>
        </>
      }
    >
      <Button onClick={() => void showDocument(null)}>
        <ArrowLeftIcon />
        {t("common.back")}
      </Button>
      {screen.canFollow && (
        <Button
          aria-pressed={!!view.follow}
          onClick={() => void showDocument(file, { follow: !view.follow })}
        >
          {view.follow
            ? t("fileManager.follow.stopFollowing")
            : t("fileManager.follow.follow")}
        </Button>
      )}
      <span className="min-w-0 truncate font-mono text-small" title={file.path}>
        {file.path}
      </span>
    </ActionRow>
  );
}

/** The open file, as text, a followed log or bytes. */
export function DocumentBody({
  screen,
  host,
  file,
  sessionId,
}: {
  screen: FilesScreenModel;
  host: SSHHost;
  file: FileItem;
  sessionId: string;
}) {
  const { view, showDocument, closeDocument, dirty } = screen.documents;
  const body = () => {
    if (view.follow) {
      return (
        <Suspense fallback={<LoadingState />}>
          <FollowView key={file.path} path={file.path} sessionId={sessionId} />
        </Suspense>
      );
    }
    if (view.hex) {
      return (
        <Suspense fallback={<LoadingState />}>
          <HexView
            key={file.path}
            path={file.path}
            sessionId={sessionId}
            canFind={screen.canSearch}
          />
        </Suspense>
      );
    }
    return (
      <FileDocument
        key={file.path}
        file={file}
        line={view.line}
        lineNonce={view.nonce}
        sshHost={host}
        sshSessionId={sessionId}
        onFileNotFound={screen.bookmarks.handleFileNotFound}
        onTooLarge={() => void showDocument(file, { hex: true })}
        onDirtyChange={(value) => {
          dirty.current = value;
        }}
        onClose={() => void closeDocument()}
      />
    );
  };
  return (
    <Pane edge="top" className="flex-1 overflow-hidden">
      {body()}
    </Pane>
  );
}
