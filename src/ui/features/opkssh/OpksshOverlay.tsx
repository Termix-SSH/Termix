import { useRef } from "react";
import { useTranslation } from "@/app-api";
import {
  useSignInOverlay,
  type SignInOverlayProps,
} from "@/ssh/dialogs/use-sign-in-overlay";
import {
  OpksshDialog,
  type SignInProvider,
  type SignInStage,
} from "./OpksshDialog";

interface DialogState {
  authUrl: string;
  /** The provider's page once one was picked, to open it again. */
  openedUrl?: string;
  requestId: string;
  stage: SignInStage;
  error?: string;
  providers?: SignInProvider[];
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

function openWindow(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Runs the OPKSSH browser sign-in for a terminal: asks the server to start
 * it, shows the provider chooser, and reconnects once the certificate is
 * stored.
 */
export function OpksshOverlay(props: SignInOverlayProps) {
  const { fail, send, connectPayload, backgroundColor } = props;
  const { t } = useTranslation();
  // A second "auth required" after a sign-in means the certificate did not work.
  const failedRef = useRef(false);

  const { dialog, setDialog, open, close, hold, clearTimer } =
    useSignInOverlay<DialogState>(
      props,
      (message) => {
        const showError = (error: string) => {
          clearTimer();
          // It never got as far as a certificate, so the next try may ask.
          failedRef.current = false;
          setDialog((current) => ({
            authUrl: "",
            requestId: text(message.requestId),
            ...current,
            stage: "error",
            error,
          }));
        };
        switch (message.type) {
          case "opkssh_auth_required":
            hold(true);
            if (failedRef.current) {
              close();
              fail(t("errors.authFailed"));
            } else {
              failedRef.current = true;
              send("opkssh_start_auth", { hostId: message.hostId });
            }
            break;
          case "opkssh_status":
            if (message.stage === "chooser") {
              open({
                authUrl: text(message.url),
                requestId: text(message.requestId),
                stage: "chooser",
                providers: Array.isArray(message.providers)
                  ? (message.providers as SignInProvider[])
                  : undefined,
              });
            } else {
              const stage = message.stage as SignInStage;
              setDialog((current) => current && { ...current, stage });
            }
            break;
          case "opkssh_completed":
            clearTimer();
            setDialog(null);
            send("opkssh_auth_completed", connectPayload());
            break;
          case "opkssh_error":
            showError(String(message.error ?? ""));
            break;
          case "opkssh_timeout":
            showError(t("errors.timeout"));
            break;
          case "opkssh_config_error":
            showError(String(message.instructions || message.error || ""));
            break;
        }
      },
      () => {
        failedRef.current = false;
      },
    );

  if (!dialog) return null;

  return (
    <OpksshDialog
      authUrl={dialog.authUrl}
      stage={dialog.stage}
      error={dialog.error}
      providers={dialog.providers}
      onCancel={() => {
        if (dialog.requestId) {
          send("opkssh_cancel", { requestId: dialog.requestId });
        }
        close();
      }}
      onOpenUrl={() => {
        const url = dialog.openedUrl ?? dialog.authUrl;
        if (url) openWindow(url);
      }}
      onSelectProvider={(alias) => {
        if (!dialog.authUrl) return;
        const openedUrl = `${dialog.authUrl}/select?op=${encodeURIComponent(alias)}`;
        openWindow(openedUrl);
        setDialog(
          (current) => current && { ...current, openedUrl, stage: "waiting" },
        );
      }}
      backgroundColor={backgroundColor}
    />
  );
}
