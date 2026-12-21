import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import {
  IdpSignInDialog,
  type SignInStage,
} from "@/ssh/dialogs/IdpSignInDialog";

type SessionMessage = { type: string; [key: string]: unknown };

/** What the terminal hands a "terminal.overlay" component. */
export interface SshCertOverlayProps {
  backgroundColor?: string;
  subscribe: (listener: (message: SessionMessage) => void) => () => void;
  holdConnectTimeout: (held: boolean) => void;
  fail: (message: string) => void;
  disconnect: () => void;
  send: (type: string, data?: unknown) => void;
  connectPayload: () => Record<string, unknown>;
}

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
 * The server's five minute sign-in limit, plus a little in case its timeout
 * message never arrives.
 */
export const DIALOG_TIMEOUT_MS = 5 * 60 * 1000 + 15_000;

/**
 * Runs the browser sign-in for a certificate profile: asks the server to
 * start it, opens the identity provider when asked, and reconnects once the
 * certificate is signed. The wire messages are the ones 26.12 used.
 */
export function SshCertOverlay({
  subscribe,
  holdConnectTimeout,
  fail,
  disconnect,
  send,
  connectPayload,
  backgroundColor,
}: SshCertOverlayProps) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldRef = useRef(false);
  // Hosts signed in during this connect. Asking again means the certificate
  // did not work.
  const signedRef = useRef(new Set<string>());
  const hostRef = useRef<unknown>(undefined);
  // The terminal replays what a late overlay missed, so skip repeats.
  const seenSeqRef = useRef(0);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
    const hold = (held: boolean) => {
      if (heldRef.current === held) return;
      heldRef.current = held;
      holdConnectTimeout(held);
    };

    const unsubscribe = subscribe((message) => {
      if (typeof message.seq === "number") {
        if (message.seq <= seenSeqRef.current) return;
        seenSeqRef.current = message.seq;
      }
      if (message.type === "connected" || message.type === "sessionAttached") {
        signedRef.current.clear();
        hold(false);
        return;
      }
      if (message.type === "session_closed") {
        signedRef.current.clear();
        clearTimer();
        setDialog(null);
        hold(false);
        return;
      }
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
      const showChooser = () => {
        setDialog({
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
        clearTimer();
        timerRef.current = setTimeout(() => {
          setDialog(null);
          hold(false);
          disconnect();
        }, DIALOG_TIMEOUT_MS);
      };

      switch (match[2]) {
        case "auth_required": {
          hold(true);
          hostRef.current = message.hostId;
          if (signedRef.current.has(String(message.hostId))) {
            signedRef.current.clear();
            clearTimer();
            setDialog(null);
            hold(false);
            fail(t("errors.authFailed"));
          } else {
            send(`${kind}_start_auth`, { hostId: message.hostId });
          }
          break;
        }
        case "auth_url":
          showChooser();
          break;
        case "status":
          if (message.stage === "chooser") showChooser();
          else {
            setDialog((current) =>
              current
                ? { ...current, stage: message.stage as SignInStage }
                : null,
            );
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
    });

    return () => {
      unsubscribe();
      clearTimer();
      if (heldRef.current) {
        heldRef.current = false;
        holdConnectTimeout(false);
      }
    };
  }, [
    subscribe,
    holdConnectTimeout,
    fail,
    disconnect,
    send,
    connectPayload,
    t,
  ]);

  if (!dialog) return null;

  const close = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (dialog.stage !== "error") {
      send(`${dialog.kind}_cancel`, {
        hostId: dialog.hostId,
        requestId: dialog.requestId,
      });
    }
    setDialog(null);
    if (heldRef.current) {
      heldRef.current = false;
      holdConnectTimeout(false);
    }
  };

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
      onCancel={close}
      onOpenUrl={() => {
        if (!dialog.authUrl) return;
        window.open(dialog.authUrl, "_blank", "noopener,noreferrer");
        setDialog((current) =>
          current ? { ...current, stage: "waiting" } : null,
        );
      }}
      backgroundColor={backgroundColor}
    />
  );
}
