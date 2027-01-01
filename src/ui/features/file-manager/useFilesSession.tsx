import { logActivity, useConnectionRetry } from "@/app-api";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  connectSSH,
  keepSSHAlive,
  type listSSHFiles,
} from "./api/ssh-file-operations-api";
import type { SSHConnectionError } from "./file-manager-types.ts";
import { listAfterConnect } from "./first-listing";
import { canOpenFiles, filesSessionId } from "./host-settings";
import { hostLogin } from "./connect-login";
import { needsUsername } from "./lib/ask-username";
import { getErrorMessage } from "@/lib/error-message";
import { authDialogReasonFor } from "@/ssh/dialogs/auth-reason";
import { asHttpError } from "./lib/http-error";
import { reconnectHost } from "./reconnect-host";
import type { useFilesState } from "./useFilesState";

type LoginWants = Partial<
  Pick<
    Awaited<ReturnType<typeof connectSSH>>,
    | "status"
    | "reason"
    | "requires_totp"
    | "requires_browser_sign_in"
    | "prompt"
    | "url"
    | "code"
    | "label"
  >
>;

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
    (errorMessage: string, error?: unknown) => {
      setHasConnectionError(true);
      setLastConnectionError(errorMessage);
      addLog({
        type: "error",
        stage: "connection",
        message: errorMessage,
      });
      connectRetryRef.current?.markFailed(error);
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

  /** Asks for what the host still wants. False when it wants nothing. */
  function askForLogin(
    wants: LoginWants | null | undefined,
    sessionId: string,
    reason: "no_keyboard" | "auth_failed",
  ): boolean {
    if (wants?.requires_browser_sign_in) {
      setBrowserSignInRequired(true);
      setBrowserSignInSessionId(sessionId);
      setBrowserSignInUrl(wants.url || "");
      setBrowserSignInCode(wants.code || "N/A");
      setBrowserSignInLabel(wants.label || "");
    } else if (wants?.requires_totp) {
      setTotpRequired(true);
      setTotpSessionId(sessionId);
      setTotpPrompt(wants.prompt || t("fileManager.verificationCodePrompt"));
    } else if (wants?.status === "auth_required") {
      setAuthDialogReason(authDialogReasonFor(wants.reason, reason));
      setShowAuthDialog(true);
    } else if (wants?.status === "passphrase_required") {
      setShowPassphraseDialog(true);
    } else {
      return false;
    }
    return true;
  }

  /** Signed in: shows the folder of the pane. True when it could be listed. */
  async function openSession(sessionId: string): Promise<boolean> {
    setSshSessionId(sessionId);
    connectRetryRef.current.markConnected();
    try {
      const requestId = ++directoryRequestRef.current;
      const response = await listAfterConnect(sessionId, currentPath);
      publishConnectedListing(sessionId, currentPath, response, requestId);
      clearSelection();
      initialLoadDoneRef.current = true;
      void logFileManagerActivity();
      return true;
    } catch (error: unknown) {
      reportConnectedListingError(error, currentPath);
      return false;
    }
  }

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

      const result = await connectSSH(sessionId, hostLogin(currentHost));
      if (askForLogin(result, sessionId, "no_keyboard")) return;
      await openSession(sessionId);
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
        const sessionId = sshError.sessionId || filesSessionId(currentHost);
        if (askForLogin(sshError, sessionId, "no_keyboard")) return;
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
        error,
      );
    } finally {
      setIsLoading(false);
      isConnectingRef.current = false;
    }
  }

  async function ensureSSHConnection() {
    if (!sshSessionId || !currentHost) return;

    try {
      await reconnectHost(sshSessionId, currentHost, t);
    } catch (error) {
      if ((error as SSHConnectionError).asksForFactor) setAskFactor(true);
      throw error;
    }
  }
  return {
    ensureSSHConnection,
    handleCloseWithError,
    connectRetryRef,
    askForLogin,
    openSession,
    connectRetry,
    lastConnectionError,
    initializeSSHConnection,
  };
}
