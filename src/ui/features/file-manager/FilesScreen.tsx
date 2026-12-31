import { ConnectionLogProvider } from "@/components/connection/ConnectionLogContext";
import { WindowManager } from "./components/WindowManager.tsx";
import type { FileManagerProps } from "./file-manager-types.ts";
import { fileProtocol } from "./host-settings";
import { usePreferredProtocol } from "./lib/file-protocol";
import { ConnectingScreen, DroppedScreen } from "./screen/FilesConnection";
import { DocumentBody, DocumentHeader } from "./screen/FilesDocument";
import { FilesBrowser } from "./screen/FilesBrowser";
import { FilesPrompts, FolderViews } from "./screen/FilesPrompts";
import { useFilesScreen } from "./screen/useFilesScreen";

function FileManagerContent(props: FileManagerProps) {
  const screen = useFilesScreen(props);
  const { currentHost, t, sshSessionId, paneRootRef } = screen.state;
  const { active } = screen.documents;

  if (!currentHost) {
    return (
      <div className="h-full flex items-center justify-center">
        <div className="text-center">
          <p className="text-title text-fg-dim mb-4">
            {t("fileManager.selectHostToStart")}
          </p>
        </div>
      </div>
    );
  }

  // No session yet: the connection screen stays up through failures and
  // retries, instead of falling through to an empty file tree. A login
  // prompt still gets the main view, which draws it.
  const { state } = screen;
  const awaitingPrompt =
    state.totpRequired ||
    state.browserSignInRequired ||
    state.showAuthDialog ||
    state.askFactor ||
    state.askingUsername ||
    state.showPassphraseDialog;
  if (!sshSessionId && !awaitingPrompt) {
    return <ConnectingScreen screen={screen} host={currentHost} />;
  }

  return (
    <div
      ref={paneRootRef}
      className="h-full flex flex-col relative overflow-hidden isolate"
    >
      {active && <DocumentHeader screen={screen} file={active} />}
      {active && sshSessionId ? (
        <DocumentBody
          screen={screen}
          host={currentHost}
          file={active}
          sessionId={sshSessionId}
        />
      ) : (
        <div
          data-layout="table"
          className="flex flex-1 min-h-0 min-w-0 flex-col"
        >
          <FilesBrowser screen={screen} host={currentHost} />
          <FolderViews screen={screen} host={currentHost} />
        </div>
      )}
      <FilesPrompts screen={screen} host={currentHost} />
      <DroppedScreen screen={screen} host={currentHost} />
    </div>
  );
}

export function FileManager(props: FileManagerProps) {
  // A new protocol is a new connection, so the view starts over.
  const preferred = usePreferredProtocol(props.initialHost?.id);
  const protocol = fileProtocol(props.initialHost ?? null, preferred);
  return (
    <ConnectionLogProvider>
      <WindowManager key={protocol ?? "none"}>
        <FileManagerContent {...props} />
      </WindowManager>
    </ConnectionLogProvider>
  );
}
