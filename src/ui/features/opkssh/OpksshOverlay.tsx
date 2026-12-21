import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import {
  OpksshDialog,
  type SignInProvider,
  type SignInStage,
} from "./OpksshDialog";

type SessionMessage = { type: string; [key: string]: unknown };

/** What the terminal hands a "terminal.overlay" component. */
export interface OpksshOverlayProps {
  host: { id?: number | string; [key: string]: unknown } | undefined;
  backgroundColor?: string;
  subscribe: (listener: (message: SessionMessage) => void) => () => void;
  holdConnectTimeout: (held: boolean) => void;
  fail: (message: string) => void;
  disconnect: () => void;
  send: (type: string, data?: unknown) => void;
  connectPayload: () => Record<string, unknown>;
}

interface DialogState {
  authUrl: string;
  requestId: string;
  stage: SignInStage;
  error?: string;
  providers?: SignInProvider[];
}

/**
 * The server's five minute sign-in limit, plus a little in case its timeout
 * message never arrives.
 */
export const DIALOG_TIMEOUT_MS = 5 * 60 * 1000 + 15_000;

function openWindow(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}

/**
 * Runs the OPKSSH browser sign-in for a terminal: asks the server to start
 * it, shows the provider chooser, and reconnects once the certificate is
 * stored.
 */
export function OpksshOverlay({
  subscribe,
  holdConnectTimeout,
  fail,
  disconnect,
  send,
  connectPayload,
  backgroundColor,
}: OpksshOverlayProps) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldRef = useRef(false);
  // A second "auth required" after a sign-in means the certificate did not work.
  const failedRef = useRef(false);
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
    const showError = (requestId: unknown, error: string) => {
      clearTimer();
      setDialog((current) =>
        current
          ? { ...current, stage: "error", error }
          : {
              authUrl: "",
              requestId: typeof requestId === "string" ? requestId : "",
              stage: "error",
              error,
            },
      );
    };

    const unsubscribe = subscribe((message) => {
      if (typeof message.seq === "number") {
        if (message.seq <= seenSeqRef.current) return;
        seenSeqRef.current = message.seq;
      }
      switch (message.type) {
        case "opkssh_auth_required":
          hold(true);
          if (failedRef.current) {
            clearTimer();
            setDialog(null);
            hold(false);
            fail(t("errors.authFailed"));
          } else {
            failedRef.current = true;
            send("opkssh_start_auth", { hostId: message.hostId });
          }
          break;
        case "opkssh_status":
          if (message.stage === "chooser") {
            setDialog({
              authUrl: typeof message.url === "string" ? message.url : "",
              requestId:
                typeof message.requestId === "string" ? message.requestId : "",
              stage: "chooser",
              providers: Array.isArray(message.providers)
                ? (message.providers as SignInProvider[])
                : undefined,
            });
            clearTimer();
            timerRef.current = setTimeout(() => {
              setDialog(null);
              hold(false);
              disconnect();
            }, DIALOG_TIMEOUT_MS);
          } else {
            setDialog((current) =>
              current
                ? { ...current, stage: message.stage as SignInStage }
                : null,
            );
          }
          break;
        case "opkssh_completed":
          clearTimer();
          setDialog(null);
          send("opkssh_auth_completed", connectPayload());
          break;
        case "opkssh_error":
          failedRef.current = true;
          showError(message.requestId, String(message.error ?? ""));
          break;
        case "opkssh_timeout":
          failedRef.current = true;
          showError(message.requestId, t("errors.timeout"));
          break;
        case "opkssh_config_error":
          showError(
            message.requestId,
            String(message.instructions || message.error || ""),
          );
          break;
        case "connected":
        case "sessionAttached":
          failedRef.current = false;
          hold(false);
          break;
        case "session_closed":
          clearTimer();
          setDialog(null);
          hold(false);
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
    if (dialog.requestId) {
      send("opkssh_cancel", { requestId: dialog.requestId });
    }
    setDialog(null);
    if (heldRef.current) {
      heldRef.current = false;
      holdConnectTimeout(false);
    }
  };

  return (
    <OpksshDialog
      authUrl={dialog.authUrl}
      stage={dialog.stage}
      error={dialog.error}
      providers={dialog.providers}
      onCancel={close}
      onOpenUrl={() => {
        if (dialog.authUrl) openWindow(dialog.authUrl);
      }}
      onSelectProvider={(alias) => {
        if (!dialog.authUrl) return;
        openWindow(`${dialog.authUrl}/select?op=${encodeURIComponent(alias)}`);
        setDialog((current) =>
          current ? { ...current, stage: "waiting" } : null,
        );
      }}
      backgroundColor={backgroundColor}
    />
  );
}
