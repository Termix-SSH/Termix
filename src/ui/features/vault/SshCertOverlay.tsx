import { useRef } from "react";
import { useTranslation } from "@/app-api";
import {
  IdpSignInDialog,
  type SignInStage,
} from "@/ssh/dialogs/IdpSignInDialog";
import {
  useSignInOverlay,
  type SignInOverlayProps,
} from "@/ssh/dialogs/use-sign-in-overlay";

/** The message prefix: "vault" for Vault and OpenBao, "stepca" for step-ca. */
type Kind = "vault" | "stepca";

interface DialogState {
  kind: Kind;
  authUrl: string;
  requestId: string;
  hostId?: unknown;
  provider?: string;
  stage: SignInStage;
  error?: string;
}

const MESSAGE = /^(vault|stepca)_(.+)$/;

/**
 * Runs the browser sign-in for a certificate profile: asks the server to
 * start it, opens the identity provider when asked, and reconnects once the
 * certificate is signed. The wire messages are the ones 26.12 used.
 */
export function SshCertOverlay(props: SignInOverlayProps) {
  const { fail, send, connectPayload, backgroundColor } = props;
  const { t } = useTranslation();
  // Hosts signed in during this connect. Asking again means the certificate
  // did not work.
  const signedRef = useRef(new Set<string>());
  const hostRef = useRef<unknown>(undefined);

  const { dialog, setDialog, open, close, hold, clearTimer } =
    useSignInOverlay<DialogState>(
      props,
      (message) => {
        const match = MESSAGE.exec(message.type);
        if (!match) return;
        const kind = match[1] as Kind;
        const requestId =
          typeof message.requestId === "string" ? message.requestId : "";
        const showError = (error: string) => {
          signedRef.current.clear();
          clearTimer();
          setDialog((current) => ({
            ...current,
            kind,
            authUrl: "",
            requestId,
            stage: "error",
            error: error || t("dialog.failed"),
          }));
        };
        const showChooser = () =>
          open({
            kind,
            authUrl: typeof message.url === "string" ? message.url : "",
            requestId,
            hostId: message.hostId ?? hostRef.current,
            provider:
              kind === "stepca"
                ? "step-ca"
                : typeof message.provider === "string"
                  ? message.provider
                  : "vault",
            stage: "chooser",
          });

        switch (match[2]) {
          case "auth_required":
            hold(true);
            hostRef.current = message.hostId;
            if (signedRef.current.has(String(message.hostId))) {
              signedRef.current.clear();
              close();
              fail(t("errors.authFailed"));
            } else {
              send(`${kind}_start_auth`, { hostId: message.hostId });
            }
            break;
          case "auth_url":
            showChooser();
            break;
          case "status":
            if (message.stage === "chooser") showChooser();
            else {
              const stage = message.stage as SignInStage;
              setDialog((current) => current && { ...current, stage });
            }
            break;
          case "completed":
            clearTimer();
            setDialog(null);
            signedRef.current.add(String(hostRef.current));
            send(`${kind}_auth_completed`, connectPayload());
            break;
          case "error":
          case "config_error":
            showError(String(message.error ?? ""));
            break;
          case "timeout":
            showError(t("errors.timeout"));
            break;
        }
      },
      () => signedRef.current.clear(),
    );

  if (!dialog) return null;

  return (
    <IdpSignInDialog
      authUrl={dialog.authUrl}
      stage={dialog.stage}
      error={dialog.error}
      title={
        dialog.provider
          ? t("dialog.providerTitle", {
              provider: t(`profiles.providers.${dialog.provider}`),
            })
          : t("dialog.title")
      }
      description={t("dialog.description")}
      openLabel={t("dialog.openBrowser")}
      waitingLabel={t("dialog.waiting")}
      authenticatingLabel={t("dialog.authenticating")}
      onCancel={() => {
        if (dialog.stage !== "error") {
          send(`${dialog.kind}_cancel`, {
            hostId: dialog.hostId,
            requestId: dialog.requestId,
          });
        }
        close();
      }}
      onOpenUrl={() => {
        if (!dialog.authUrl) return;
        window.open(dialog.authUrl, "_blank", "noopener,noreferrer");
        setDialog((current) => current && { ...current, stage: "waiting" });
      }}
      backgroundColor={backgroundColor}
    />
  );
}
