import { toast } from "sonner";
import {
  connectSSH,
  verifySSHBrowserSignIn,
  verifySSHTOTP,
} from "./api/ssh-file-operations-api";
import type { SSHConnectionError } from "./file-manager-types.ts";
import { hostLogin } from "./connect-login";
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
    setTotpSessionId,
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
    setAuthDialogReason,
    setShowPassphraseDialog,
    setAskFactor,
  } = stateActions;
  const { askForLogin, openSession } = sessionActions;

  async function openWithGreeting(sessionId: string) {
    if (await openSession(sessionId))
      toast.success(t("fileManager.connectedSuccessfully"));
  }

  async function handleTotpSubmit(code: string) {
    if (!totpSessionId || !code) return;

    try {
      setIsLoading(true);
      const result = await verifySSHTOTP(totpSessionId, code);

      if (result?.status === "success") {
        setTotpRequired(false);
        setTotpPrompt("");
        setTotpSessionId(null);
        await openWithGreeting(totpSessionId);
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
        setBrowserSignInSessionId(null);
        await openWithGreeting(browserSignInSessionId);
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
        ...hostLogin(currentHost),
        password: credentials.password,
        sshKey: credentials.sshKey,
        keyPassword: credentials.keyPassword,
        authType: credentials.password ? "password" : "key",
        forceKeyboardInteractive: undefined,
        userTypedLogin: true,
      });
      if (askForLogin(result, sessionId, "auth_failed")) {
        if (result?.status === "auth_required")
          toast.error(t("fileManager.authenticationFailed"));
        return;
      }
      await openWithGreeting(sessionId);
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
        ...hostLogin(currentHost),
        password: undefined,
        keyPassword: passphrase,
        authType: "key",
        forceKeyboardInteractive: undefined,
      });
      if (askForLogin(result, sessionId, "auth_failed")) {
        if (result?.status === "passphrase_required")
          toast.error(t("fileManager.incorrectPassphrase"));
        return;
      }
      await openWithGreeting(sessionId);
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
