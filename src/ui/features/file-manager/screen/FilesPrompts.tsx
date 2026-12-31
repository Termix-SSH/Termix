import { lazy, Suspense } from "react";
import { ConnectVerifyPrompt } from "@/auth/StepUpPrompt";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";
import { AskUsernamePrompt } from "../AskUsernamePrompt";
import { FileManagerDialogs } from "../FileManagerDialogs";
import { FileManagerTrashDialog } from "../FileManagerTrashDialog";
import { TransferToHostDialog } from "../components/TransferToHostDialog";
import type { SSHHost } from "../host-types";
import { filesSessionId } from "../host-settings";
import { rememberUsername, setAskedUsername } from "../lib/ask-username";
import { invalidateCachedFileList } from "../lib/file-list-request-cache";
import type { FilesScreenModel } from "./useFilesScreen";

const UnfinishedUploads = lazy(() => import("../components/UnfinishedUploads"));
const LinkDialog = lazy(() => import("../components/LinkDialog"));

interface Props {
  screen: FilesScreenModel;
  host: SSHHost;
}

/** Views that belong to the folder listing: unfinished uploads and trash. */
export function FolderViews({ screen, host }: Props) {
  const { state, directory } = screen;
  const { sshSessionId, currentPath } = state;
  return (
    <>
      {screen.unfinishedOpen && sshSessionId && (
        <Suspense fallback={null}>
          <UnfinishedUploads
            sessionId={sshSessionId}
            host={host}
            onClose={() => screen.setUnfinishedOpen(false)}
            onContinue={screen.transfers.continueUpload}
          />
        </Suspense>
      )}
      <FileManagerTrashDialog
        open={state.trashOpen}
        onOpenChange={state.setTrashOpen}
        sessionId={sshSessionId}
        host={host}
        onChanged={() => {
          if (sshSessionId) {
            invalidateCachedFileList(sshSessionId, currentPath);
          }
          void directory.handleRefreshDirectory();
        }}
      />
    </>
  );
}

/** Prompts needed to get a session: passphrase, second factor, username. */
function LoginPrompts({ screen, host }: Props) {
  const { state, login, session } = screen;
  return (
    <>
      <PassphraseDialog
        isOpen={state.showPassphraseDialog}
        onSubmit={login.handlePassphraseSubmit}
        onCancel={login.handlePassphraseCancel}
        hostInfo={{
          ip: host.ip,
          port: host.port,
          username: host.username,
          name: host.name,
        }}
        backgroundColor="var(--tmx-content)"
      />
      {state.askFactor && (
        <ConnectVerifyPrompt
          backgroundColor="var(--tmx-content)"
          onVerified={() => {
            state.setAskFactor(false);
            void session.initializeSSHConnection();
          }}
          onCancel={() => {
            state.setAskFactor(false);
            if (!state.sshSessionId) login.handleAuthDialogCancel();
          }}
        />
      )}
      <AskUsernamePrompt
        open={state.askingUsername}
        hostId={host.id}
        hostName={host.name || host.ip}
        onCancel={() => {
          state.setAskingUsername(false);
          state.setHasConnectionError(true);
        }}
        onSubmit={(name) => {
          setAskedUsername(filesSessionId(host), name);
          rememberUsername(host.id, name);
          state.setAskingUsername(false);
          void session.initializeSSHConnection();
        }}
      />
    </>
  );
}

export function FilesPrompts({ screen, host }: Props) {
  const { state, login, edit, deletion, archive, clipboard, conflicts } =
    screen;
  const { sshSessionId } = state;
  const { linkRequest } = screen;
  return (
    <>
      <TransferToHostDialog
        open={state.transferDialogOpen}
        onOpenChange={state.setTransferDialogOpen}
        files={state.transferFiles}
        move={state.transferMove}
        sourceHost={host}
        sourceSessionId={sshSessionId}
        onConfirm={clipboard.handleTransferConfirm}
      />
      <FileManagerDialogs
        nameConflict={conflicts.nameConflict}
        onResolveConflict={conflicts.resolveConflict}
        compressDialogFiles={state.compressDialogFiles}
        setCompressDialogFiles={state.setCompressDialogFiles}
        handleCompress={archive.handleCompress}
        totpRequired={state.totpRequired}
        totpPrompt={state.totpPrompt}
        handleTotpSubmit={login.handleTotpSubmit}
        handleTotpCancel={login.handleTotpCancel}
        browserSignInRequired={state.browserSignInRequired}
        browserSignInUrl={state.browserSignInUrl}
        browserSignInCode={state.browserSignInCode}
        browserSignInLabel={state.browserSignInLabel}
        handleBrowserSignInContinue={login.handleBrowserSignInContinue}
        handleBrowserSignInCancel={login.handleBrowserSignInCancel}
        handleBrowserSignInOpenUrl={login.handleBrowserSignInOpenUrl}
        currentHost={host}
        showAuthDialog={state.showAuthDialog}
        authDialogReason={state.authDialogReason}
        handleAuthDialogSubmit={login.handleAuthDialogSubmit}
        handleAuthDialogCancel={login.handleAuthDialogCancel}
        permissionsDialogFile={state.permissionsDialogFile}
        setPermissionsDialogFile={state.setPermissionsDialogFile}
        handleSavePermissions={edit.handleSavePermissions}
        permissionsSessionId={
          screen.hostTools && screen.canChange
            ? (sshSessionId ?? undefined)
            : undefined
        }
        onPermissionsChanged={screen.directory.handleRefreshDirectory}
        sudoDialogOpen={state.sudoDialogOpen}
        setSudoDialogOpen={state.setSudoDialogOpen}
        setPendingSudoOperation={(op) =>
          op ? state.setPendingSudoOperation(op) : deletion.dismissSudo()
        }
        handleSudoPasswordSubmit={deletion.handleSudoPasswordSubmit}
      />
      {linkRequest && sshSessionId && (
        <Suspense fallback={null}>
          <LinkDialog
            request={linkRequest}
            sessionId={sshSessionId}
            onClose={() => screen.setLinkRequest(null)}
            onSaved={screen.directory.handleRefreshDirectory}
          />
        </Suspense>
      )}
      <LoginPrompts screen={screen} host={host} />
    </>
  );
}
