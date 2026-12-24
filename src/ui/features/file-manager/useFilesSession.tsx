import { logActivity, useConnectionRetry } from "@/app-api";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  connectSSH,
  getSSHStatus,
  keepSSHAlive,
  type listSSHFiles,
} from "./api/ssh-file-operations-api";
import type { SSHConnectionError } from "./file-manager-types.ts";
import { listAfterConnect } from "./first-listing";
import { canOpenFiles, filesSessionId } from "./host-settings";
import { needsUsername } from "./lib/ask-username";
import { getErrorMessage } from "@/lib/error-message";
import { asHttpError } from "./lib/http-error";
import type { useFilesState } from "./useFilesState";

export function useFilesSession(
  stateActions: ReturnType<typeof useFilesState>,
) {
  const {
    initialLoadDoneRef,
    setPendingSudoOperation,
    setSudoDialogOpen,
    setFiles,
    setListError,
    directoryRequestRef,
    setPrefetchListing,
    setCurrentPath,
    setNavHistory,
    lastSuccessfulPathRef,
    sshSessionId,
    keepaliveTimerRef,
    setHasConnectionError,
    addLog,
    currentHost,
    totpRequired,
    browserSignInRequired,
    showAuthDialog,
    askFactor,
    setAskFactor,
    showPassphraseDialog,
    hostKeyChanged,
    isVisible,
    activityLoggedRef,
    activityLoggingRef,
    t,
    setIsLoading,
    setAskingUsername,
    clearLogs,
    setBrowserSignInRequired,
    setBrowserSignInSessionId,
    setBrowserSignInUrl,
    setBrowserSignInCode,
    setBrowserSignInLabel,
    setTotpRequired,
    setTotpSessionId,
    setTotpPrompt,
    setAuthDialogReason,
    setShowAuthDialog,
    setShowPassphraseDialog,
    setSshSessionId,
    currentPath,
    clearSelection,
    setHostKeyChanged,
  } = stateActions;

  /**
   * The first listing after connecting failed. Say why where the files would
   * be, or ask for sudo, rather than show an empty folder.
   */
  function reportConnectedListingError(error: unknown, path: string) {
    initialLoadDoneRef.current = true;
    const data = asHttpError(error).response?.data as
      { needsSudo?: boolean; error?: string } | undefined;
    if (data?.needsSudo) {
      setPendingSudoOperation({ type: "navigate", path });
      setSudoDialogOpen(true);
      return;
    }
    setFiles([]);
    setListError(data?.error || getErrorMessage(error, String(error)));
  }

  function publishConnectedListing(
    sessionId: string,
    path: string,
    response: Awaited<ReturnType<typeof listSSHFiles>>,
    requestId: number,
  ) {
    // A newer navigation owns the pane; don't let a slow auth listing win.
    if (directoryRequestRef.current !== requestId) return;
    const files = Array.isArray(response) ? response : response?.files || [];
    const listedPath = response.path || path;
    setFiles(files);
    setPrefetchListing({ sessionId, path: listedPath, files });
    setCurrentPath(listedPath);
    setNavHistory((history) =>
      history.map((entry) => (entry === path ? listedPath : entry)),
    );
    lastSuccessfulPathRef.current = listedPath;
  }

  const startKeepalive = useCallback(() => {
    if (!sshSessionId) return;

    if (keepaliveTimerRef.current) {
      clearInterval(keepaliveTimerRef.current);
    }

    keepaliveTimerRef.current = setInterval(async () => {
      if (sshSessionId) {
        try {
          await keepSSHAlive(sshSessionId);
        } catch {
          // The next request reconnects
        }
      }
    }, 30 * 1000);
  }, [sshSessionId, keepaliveTimerRef]);

  const stopKeepalive = useCallback(() => {
    if (keepaliveTimerRef.current) {
      clearInterval(keepaliveTimerRef.current);
      keepaliveTimerRef.current = null;
    }
  }, [keepaliveTimerRef]);

  const [lastConnectionError, setLastConnectionError] = useState<string | null>(
    null,
  );
  const handleCloseWithError = useCallback(
    (errorMessage: string) => {
      setHasConnectionError(true);
      setLastConnectionError(errorMessage);
      addLog({
        type: "error",
        stage: "connection",
        message: errorMessage,
      });
      connectRetryRef.current?.markFailed();
    },
    [addLog, setHasConnectionError],
  );

  const connectRetry = useConnectionRetry({
    connect: () => {
      void initializeSSHConnection();
    },
    enabled:
      !!currentHost &&
      !sshSessionId &&
      !totpRequired &&
      !browserSignInRequired &&
      !showAuthDialog &&
      !askFactor &&
      !showPassphraseDialog &&
      !hostKeyChanged,
    autoStart: false,
  });
  const connectRetryRef = useRef(connectRetry);
  connectRetryRef.current = connectRetry;

  useEffect(() => {
    if (currentHost) {
      connectRetryRef.current.reset();
      connectRetryRef.current.retryNow();
    }
  }, [currentHost]);

  useEffect(() => {
    if (sshSessionId && isVisible) {
      startKeepalive();
    } else {
      stopKeepalive();
    }

    return () => {
      stopKeepalive();
    };
  }, [sshSessionId, isVisible, startKeepalive, stopKeepalive]);

  const logFileManagerActivity = useCallback(async () => {
    if (
      !currentHost?.id ||
      activityLoggedRef.current ||
      activityLoggingRef.current
    ) {
      return;
    }

    activityLoggingRef.current = true;
    activityLoggedRef.current = true;

    try {
      const hostName =
        currentHost.name || `${currentHost.username}@${currentHost.ip}`;
      await logActivity("file_manager", currentHost.id, hostName);
    } catch {
      activityLoggedRef.current = false;
    } finally {
      activityLoggingRef.current = false;
    }
  }, [currentHost, activityLoggedRef, activityLoggingRef]);

  const isConnectingRef = useRef(false);

  async function initializeSSHConnection() {
    if (!currentHost || isConnectingRef.current) return;

    if (!canOpenFiles(currentHost)) {
      setHasConnectionError(true);
      addLog({
        type: "error",
        stage: "error",
        message: t("fileManager.sshRequiredForFileManager"),
      });
      setIsLoading(false);
      return;
    }

    if (needsUsername(filesSessionId(currentHost), currentHost.username)) {
      setIsLoading(false);
      setAskingUsername(true);
      return;
    }

    isConnectingRef.current = true;

    try {
      setIsLoading(true);
      initialLoadDoneRef.current = false;
      setHasConnectionError(false);
      clearLogs();

      const sessionId = filesSessionId(currentHost);

      const result = await connectSSH(sessionId, {
        hostId: currentHost.id,
        connectionOrigin: currentHost.connectionOrigin,
        syncId: currentHost.syncId ?? null,
        ip: currentHost.ip,
        port: currentHost.port,
        username: currentHost.username,
        password: currentHost.password,
        sshKey: currentHost.key,
        keyPassword: currentHost.keyPassword,
        authType: currentHost.authType,
        credentialId: currentHost.credentialId,
        userId: currentHost.userId,
        forceKeyboardInteractive: currentHost.forceKeyboardInteractive,
        jumpHosts: currentHost.jumpHosts,
        useSocks5: currentHost.useSocks5,
        socks5Host: currentHost.socks5Host,
        socks5Port: currentHost.socks5Port,
        socks5Username: currentHost.socks5Username,
        socks5Password: currentHost.socks5Password,
        socks5ProxyChain: currentHost.socks5ProxyChain,
        quickLogin: currentHost.quickConnectLogin,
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
        setAuthDialogReason(result.reason || "no_keyboard");
        setShowAuthDialog(true);
        setIsLoading(false);
        return;
      }

      if (result?.status === "passphrase_required") {
        setShowPassphraseDialog(true);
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

        if (!result?.requires_totp) {
          logFileManagerActivity();
        }
      } catch (dirError: unknown) {
        reportConnectedListingError(dirError, currentPath);
      }
    } catch (error: unknown) {
      const sshError = error as SSHConnectionError;

      if (sshError.asksForFactor) {
        setAskFactor(true);
        return;
      }
      if (sshError.connectionLogs) {
        sshError.connectionLogs.forEach((log) => {
          addLog({
            type: log.type,
            stage: log.stage,
            message: log.message,
            details: log.details,
          });
        });
        if (sshError.requires_totp) {
          setTotpRequired(true);
          setTotpSessionId(sshError.sessionId || filesSessionId(currentHost));
          setTotpPrompt(
            sshError.prompt || t("fileManager.verificationCodePrompt"),
          );
          setIsLoading(false);
          return;
        }
        if (sshError.requires_browser_sign_in) {
          setBrowserSignInRequired(true);
          setBrowserSignInSessionId(
            sshError.sessionId || filesSessionId(currentHost),
          );
          setBrowserSignInUrl(sshError.url || "");
          setBrowserSignInCode(sshError.code || "N/A");
          setBrowserSignInLabel(sshError.label || "");
          setIsLoading(false);
          return;
        }
        if (sshError.status === "auth_required") {
          setAuthDialogReason(sshError.reason || "no_keyboard");
          setShowAuthDialog(true);
          setIsLoading(false);
          return;
        }
        if (sshError.status === "host_key_changed") {
          setHasConnectionError(true);
          setLastConnectionError(
            sshError.hostKey === "unverified"
              ? t("fileManager.hostKeyUnverified")
              : t("fileManager.hostKeyChanged"),
          );
          setHostKeyChanged(true);
          setIsLoading(false);
          return;
        }
      } else {
        addLog({
          type: "error",
          stage: "connection",
          message:
            error instanceof Error
              ? error.message
              : t("fileManager.failedToConnect"),
        });
      }

      handleCloseWithError(
        t("fileManager.failedToConnect") +
          ": " +
          getErrorMessage(error, String(error)),
      );
    } finally {
      setIsLoading(false);
      isConnectingRef.current = false;
    }
  }

  async function ensureSSHConnection() {
    if (!sshSessionId || !currentHost) return;

    const status = await getSSHStatus(sshSessionId);

    if (!status.connected) {
      await connectSSH(sshSessionId, {
        hostId: currentHost.id,
        connectionOrigin: currentHost.connectionOrigin,
        syncId: currentHost.syncId ?? null,
        ip: currentHost.ip,
        port: currentHost.port,
        username: currentHost.username,
        password: currentHost.password,
        sshKey: currentHost.key,
        keyPassword: currentHost.keyPassword,
        authType: currentHost.authType,
        credentialId: currentHost.credentialId,
        userId: currentHost.userId,
        jumpHosts: currentHost.jumpHosts,
        useSocks5: currentHost.useSocks5,
        socks5Host: currentHost.socks5Host,
        socks5Port: currentHost.socks5Port,
        socks5Username: currentHost.socks5Username,
        socks5Password: currentHost.socks5Password,
        socks5ProxyChain: currentHost.socks5ProxyChain,
        quickLogin: currentHost.quickConnectLogin,
      }).catch((error: SSHConnectionError) => {
        if (error.asksForFactor) setAskFactor(true);
        throw error;
      });
    }
  }
  return {
    ensureSSHConnection,
    handleCloseWithError,
    connectRetryRef,
    publishConnectedListing,
    logFileManagerActivity,
    reportConnectedListingError,
    connectRetry,
    lastConnectionError,
    initializeSSHConnection,
  };
}
