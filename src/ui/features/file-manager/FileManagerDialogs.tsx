import { NameConflictDialog } from "./components/NameConflictDialog";
import type { NameConflict, ConflictChoice } from "./lib/name-conflicts";
import type { FileItem, SSHHost } from "./host-types";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";
import { SSHAuthDialog } from "@/ssh/dialogs/SSHAuthDialog";
import type { AuthDialogReason } from "@/ssh/dialogs/auth-reason";
import { BrowserSignInDialog } from "@/ssh/dialogs/BrowserSignInDialog";
import { PermissionsDialog } from "./components/PermissionsDialog.tsx";
import { CompressDialog } from "./components/CompressDialog.tsx";
import { SudoPasswordDialog } from "./SudoPasswordDialog.tsx";
import type { PendingSudoOperation } from "./file-manager-types.ts";

type FileManagerDialogsProps = {
  nameConflict: (NameConflict & { id: number }) | null;
  onResolveConflict: (choice: ConflictChoice | null) => void;
  compressDialogFiles: FileItem[];
  setCompressDialogFiles: (files: FileItem[]) => void;
  handleCompress: (archiveName: string, format: string) => void | Promise<void>;
  totpRequired: boolean;
  totpPrompt: string;
  handleTotpSubmit: (code: string) => void | Promise<void>;
  handleTotpCancel: () => void;
  browserSignInRequired: boolean;
  browserSignInUrl: string;
  browserSignInCode: string;
  browserSignInLabel: string;
  handleBrowserSignInContinue: () => void | Promise<void>;
  handleBrowserSignInCancel: () => void;
  handleBrowserSignInOpenUrl: () => void;
  currentHost: SSHHost | null;
  showAuthDialog: boolean;
  authDialogReason: AuthDialogReason;
  handleAuthDialogSubmit: (credentials: {
    password?: string;
    sshKey?: string;
    keyPassword?: string;
  }) => void | Promise<void>;
  handleAuthDialogCancel: () => void;
  permissionsDialogFile: FileItem | null;
  setPermissionsDialogFile: (file: FileItem | null) => void;
  handleSavePermissions: (file: FileItem, permissions: string) => Promise<void>;
  permissionsSessionId?: string;
  onPermissionsChanged: () => void;
  sudoDialogOpen: boolean;
  setSudoDialogOpen: (open: boolean) => void;
  setPendingSudoOperation: (operation: PendingSudoOperation | null) => void;
  handleSudoPasswordSubmit: (password: string) => void | Promise<void>;
};

export function FileManagerDialogs({
  nameConflict,
  onResolveConflict,
  compressDialogFiles,
  setCompressDialogFiles,
  handleCompress,
  totpRequired,
  totpPrompt,
  handleTotpSubmit,
  handleTotpCancel,
  browserSignInRequired,
  browserSignInUrl,
  browserSignInCode,
  browserSignInLabel,
  handleBrowserSignInContinue,
  handleBrowserSignInCancel,
  handleBrowserSignInOpenUrl,
  currentHost,
  showAuthDialog,
  authDialogReason,
  handleAuthDialogSubmit,
  handleAuthDialogCancel,
  permissionsDialogFile,
  setPermissionsDialogFile,
  handleSavePermissions,
  permissionsSessionId,
  onPermissionsChanged,
  sudoDialogOpen,
  setSudoDialogOpen,
  setPendingSudoOperation,
  handleSudoPasswordSubmit,
}: FileManagerDialogsProps) {
  return (
    <>
      {nameConflict && (
        <NameConflictDialog
          key={nameConflict.id}
          conflict={nameConflict}
          onResolve={onResolveConflict}
        />
      )}
      <CompressDialog
        open={compressDialogFiles.length > 0}
        onOpenChange={(open) => !open && setCompressDialogFiles([])}
        fileNames={compressDialogFiles.map((f) => f.name)}
        onCompress={handleCompress}
      />

      <TOTPDialog
        isOpen={totpRequired}
        prompt={totpPrompt}
        onSubmit={handleTotpSubmit}
        onCancel={handleTotpCancel}
        backgroundColor="var(--tmx-content)"
      />

      <BrowserSignInDialog
        isOpen={browserSignInRequired}
        label={browserSignInLabel}
        url={browserSignInUrl}
        code={browserSignInCode}
        onContinue={handleBrowserSignInContinue}
        onCancel={handleBrowserSignInCancel}
        onOpenUrl={handleBrowserSignInOpenUrl}
        backgroundColor="var(--tmx-content)"
      />

      {currentHost && (
        <SSHAuthDialog
          isOpen={showAuthDialog}
          reason={authDialogReason}
          onSubmit={handleAuthDialogSubmit}
          onCancel={handleAuthDialogCancel}
          hostInfo={{
            ip: currentHost.ip,
            port: currentHost.port,
            username: currentHost.username,
            name: currentHost.name,
          }}
          backgroundColor="var(--tmx-content)"
        />
      )}

      <PermissionsDialog
        file={permissionsDialogFile}
        open={permissionsDialogFile !== null}
        onOpenChange={(open) => {
          if (!open) setPermissionsDialogFile(null);
        }}
        onSave={handleSavePermissions}
        sessionId={permissionsSessionId}
        onChanged={onPermissionsChanged}
      />

      <SudoPasswordDialog
        open={sudoDialogOpen}
        onOpenChange={(open) => {
          setSudoDialogOpen(open);
          if (!open) setPendingSudoOperation(null);
        }}
        onSubmit={handleSudoPasswordSubmit}
      />
    </>
  );
}
