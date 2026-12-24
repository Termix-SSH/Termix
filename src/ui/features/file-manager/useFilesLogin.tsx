import { toast } from "sonner";
import {
  connectSSH,
  verifySSHBrowserSignIn,
  verifySSHTOTP,
} from "./api/ssh-file-operations-api";
import type { SSHConnectionError } from "./file-manager-types.ts";
import { listAfterConnect } from "./first-listing";
import { filesSessionId } from "./host-settings";
import { getErrorMessage } from "@/lib/error-message";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";

export function useFilesLogin(
  stateActions: ReturnType<typeof useFilesState>,
  sessionActions: ReturnType<typeof useFilesSession>,
) {
  const {
    totpSessionId,
    setIsLoading,
    setTotpRequired,
    setTotpPrompt,
    setSshSessionId,
    setTotpSessionId,
    directoryRequestRef,
    currentPath,
    clearSelection,
    initialLoadDoneRef,
    t,
    onClose,
    browserSignInSessionId,
    setBrowserSignInRequired,
    setBrowserSignInUrl,
    setBrowserSignInCode,
    setBrowserSignInSessionId,
    browserSignInUrl,
    currentHost,
    setShowAuthDialog,
    setBrowserSignInLabel,
    setAuthDialogReason,
    setShowPassphraseDialog,
    setAskFactor,
  } = stateActions;
  const {
    connectRetryRef,
    publishConnectedListing,
    logFileManagerActivity,
    reportConnectedListingError,
  } = sessionActions;

  async function handleTotpSubmit(code: string) {
    if (!totpSessionId || !code) return;

    try {
      setIsLoading(true);
      const result = await verifySSHTOTP(totpSessionId, code);

      if (result?.status === "success") {
        setTotpRequired(false);
        setTotpPrompt("");
        setSshSessionId(totpSessionId);
        setTotpSessionId(null);
        connectRetryRef.current.markConnected();

        try {
          const authRequestId = ++directoryRequestRef.current;
          const response = await listAfterConnect(totpSessionId, currentPath);
          publishConnectedListing(
            totpSessionId,
            currentPath,
            response,
            authRequestId,
          );
          clearSelection();
          initialLoadDoneRef.current = true;
          toast.success(t("fileManager.connectedSuccessfully"));

          logFileManagerActivity();
        } catch (dirError: unknown) {
          reportConnectedListingError(dirError, currentPath);
        }
      }
    } catch {
      toast.error(t("fileManager.totpVerificationFailed"));
    } finally {
      setIsLoading(false);
    }
  }

  function handleTotpCancel() {
    setTotpRequired(false);
    setTotpPrompt("");
    setTotpSessionId(null);
    if (onClose) onClose();
  }

  async function handleBrowserSignInContinue() {
    if (!browserSignInSessionId) return;

    try {
      setIsLoading(true);
      const result = await verifySSHBrowserSignIn(browserSignInSessionId);

      if (result?.status === "success") {
        setBrowserSignInRequired(false);
        setBrowserSignInUrl("");
        setBrowserSignInCode("");
        setSshSessionId(browserSignInSessionId);
        setBrowserSignInSessionId(null);
        connectRetryRef.current.markConnected();

        try {
          const authRequestId = ++directoryRequestRef.current;
          const response = await listAfterConnect(
            browserSignInSessionId,
            currentPath,
          );
          publishConnectedListing(
            browserSignInSessionId,
            currentPath,
            response,
            authRequestId,
          );
          clearSelection();
          initialLoadDoneRef.current = true;
          toast.success(t("fileManager.connectedSuccessfully"));

          logFileManagerActivity();
        } catch (dirError: unknown) {
          reportConnectedListingError(dirError, currentPath);
        }
      }
    } catch {
      toast.error(t("fileManager.browserSignInFailed"));
    } finally {
      setIsLoading(false);
    }
  }

  function handleBrowserSignInCancel() {
    setBrowserSignInRequired(false);
    setBrowserSignInUrl("");
    setBrowserSignInCode("");
    setBrowserSignInSessionId(null);
    if (onClose) onClose();
  }

  function handleBrowserSignInOpenUrl() {
    if (browserSignInUrl) {
      window.open(browserSignInUrl, "_blank", "noopener,noreferrer");
    }
  }

  async function handleAuthDialogSubmit(credentials: {
    password?: string;
    sshKey?: string;
    keyPassword?: string;
  }) {
    if (!currentHost) return;

    try {
      setIsLoading(true);
      setShowAuthDialog(false);

      const sessionId = filesSessionId(currentHost);

      const result = await connectSSH(sessionId, {
        hostId: currentHost.id,
        connectionOrigin: currentHost.connectionOrigin,
        syncId: currentHost.syncId ?? null,
        ip: currentHost.ip,
        port: currentHost.port,
        username: currentHost.username,
        password: credentials.password,
        sshKey: credentials.sshKey,
        keyPassword: credentials.keyPassword,
        authType: credentials.password ? "password" : "key",
        credentialId: currentHost.credentialId,
        userId: currentHost.userId,
        jumpHosts: currentHost.jumpHosts,
        useSocks5: currentHost.useSocks5,
        socks5Host: currentHost.socks5Host,
        socks5Port: currentHost.socks5Port,
        socks5Username: currentHost.socks5Username,
        socks5Password: currentHost.socks5Password,
        socks5ProxyChain: currentHost.socks5ProxyChain,
      });

      if (result?.requires_browser_sign_in) {
        setBrowserSignInRequired(true);
        setBrowserSignInSessionId(sessionId);
        setBrowserSignInUrl(result.url || "");
        setBrowserSignInCode(result.code || "N/A");
        setBrowserSignInLabel(result.label || "");
        setIsLoading(false);
        return;
      }

      if (result?.requires_totp) {
        setTotpRequired(true);
        setTotpSessionId(sessionId);
        setTotpPrompt(result.prompt || t("fileManager.verificationCodePrompt"));
        setIsLoading(false);
        return;
      }

      if (result?.status === "auth_required") {
        setAuthDialogReason(result.reason || "auth_failed");
        setShowAuthDialog(true);
        setIsLoading(false);
        toast.error(t("fileManager.authenticationFailed"));
        return;
      }

      setSshSessionId(sessionId);
      connectRetryRef.current.markConnected();

      try {
        const authRequestId = ++directoryRequestRef.current;
        const response = await listAfterConnect(sessionId, currentPath);
        publishConnectedListing(
          sessionId,
          currentPath,
          response,
          authRequestId,
        );
        clearSelection();
        initialLoadDoneRef.current = true;
        toast.success(t("fileManager.connectedSuccessfully"));
        logFileManagerActivity();
      } catch (dirError: unknown) {
        reportConnectedListingError(dirError, currentPath);
      }
    } catch (error: unknown) {
      if ((error as SSHConnectionError).asksForFactor) {
        setAskFactor(true);
        return;
      }
      setAuthDialogReason("auth_failed");
      setShowAuthDialog(true);
      toast.error(
        t("fileManager.failedToConnect") +
          ": " +
          getErrorMessage(error, String(error)),
      );
    } finally {
      setIsLoading(false);
    }
  }

  function handleAuthDialogCancel() {
    setShowAuthDialog(false);
    if (onClose) onClose();
  }

  async function handlePassphraseSubmit(passphrase: string) {
    if (!currentHost) return;

    try {
      setIsLoading(true);
      setShowPassphraseDialog(false);

      const sessionId = filesSessionId(currentHost);

      const result = await connectSSH(sessionId, {
        hostId: currentHost.id,
        connectionOrigin: currentHost.connectionOrigin,
        syncId: currentHost.syncId ?? null,
        ip: currentHost.ip,
        port: currentHost.port,
        username: currentHost.username,
        sshKey: currentHost.key,
        keyPassword: passphrase,
        authType: "key",
        credentialId: currentHost.credentialId,
        userId: currentHost.userId,
        jumpHosts: currentHost.jumpHosts,
        useSocks5: currentHost.useSocks5,
        socks5Host: currentHost.socks5Host,
        socks5Port: currentHost.socks5Port,
        socks5Username: currentHost.socks5Username,
        socks5Password: currentHost.socks5Password,
        socks5ProxyChain: currentHost.socks5ProxyChain,
      });

      if (result?.status === "passphrase_required") {
        setShowPassphraseDialog(true);
        setIsLoading(false);
        toast.error(t("fileManager.incorrectPassphrase"));
        return;
      }

      if (result?.requires_totp) {
        setTotpRequired(true);
        setTotpSessionId(sessionId);
        setTotpPrompt(result.prompt || t("fileManager.verificationCodePrompt"));
        setIsLoading(false);
        return;
      }

      if (result?.status === "auth_required") {
        setAuthDialogReason(result.reason || "auth_failed");
        setShowAuthDialog(true);
        setIsLoading(false);
        return;
      }

      setSshSessionId(sessionId);
      connectRetryRef.current.markConnected();

      try {
        const authRequestId = ++directoryRequestRef.current;
        const response = await listAfterConnect(sessionId, currentPath);
        publishConnectedListing(
          sessionId,
          currentPath,
          response,
          authRequestId,
        );
        clearSelection();
        initialLoadDoneRef.current = true;
        toast.success(t("fileManager.connectedSuccessfully"));
        logFileManagerActivity();
      } catch (dirError: unknown) {
        reportConnectedListingError(dirError, currentPath);
      }
    } catch (error: unknown) {
      if ((error as SSHConnectionError).asksForFactor) {
        setAskFactor(true);
        return;
      }
      setShowPassphraseDialog(true);
      toast.error(t("fileManager.incorrectPassphrase"));
    } finally {
      setIsLoading(false);
    }
  }

  function handlePassphraseCancel() {
    setShowPassphraseDialog(false);
    if (onClose) onClose();
  }
  return {
    handlePassphraseSubmit,
    handlePassphraseCancel,
    handleTotpSubmit,
    handleTotpCancel,
    handleBrowserSignInContinue,
    handleBrowserSignInCancel,
    handleBrowserSignInOpenUrl,
    handleAuthDialogSubmit,
    handleAuthDialogCancel,
  };
}
