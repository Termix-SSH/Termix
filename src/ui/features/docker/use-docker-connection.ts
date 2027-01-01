import React from "react";
import { toast } from "sonner";
import { logActivity, useConnectionRetry, useTranslation } from "@/app-api";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import {
  authDialogReasonFor,
  type AuthDialogReason,
} from "@/ssh/dialogs/auth-reason";
import { DockerApiError, useDockerApi, type ConnectResult } from "./docker-api";
import { hostTitle, type DockerHost, type DockerValidation } from "./types";

export interface DockerPrompt {
  kind: "totp" | "browser";
  sessionId: string;
  prompt?: string;
  isPassword?: boolean;
  url?: string;
  code?: string;
  label?: string;
}

type Credentials = {
  userProvidedPassword?: string;
  userProvidedSshKey?: string;
  userProvidedKeyPassword?: string;
};

function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `docker-${Date.now()}-${hex}`;
}

/**
 * The SSH session the Docker screen works through: connect, the sign in
 * prompts, the Docker check, keepalive and retry.
 */
export function useDockerConnection({
  host,
  enabled,
  isVisible,
  onGiveUp,
}: {
  host: DockerHost | undefined;
  enabled: boolean;
  isVisible: boolean;
  /** The user cancelled a sign in prompt. */
  onGiveUp: () => void;
}) {
  const { t } = useTranslation();
  const docker = useDockerApi();
  const { addLog, setLogs, clearLogs } = useConnectionLog();
  const [sessionId, setSessionId] = React.useState<string | null>(null);
  const [validation, setValidation] = React.useState<DockerValidation | null>(
    null,
  );
  const [connecting, setConnecting] = React.useState(false);
  const [validating, setValidating] = React.useState(false);
  const [prompt, setPrompt] = React.useState<DockerPrompt | null>(null);
  const [auth, setAuth] = React.useState<AuthDialogReason | null>(null);
  const [askPassphrase, setAskPassphrase] = React.useState(false);
  const [askFactor, setAskFactor] = React.useState(false);
  const triedPassphrase = React.useRef(false);
  const [retryCount, setRetryCount] = React.useState(0);
  const loggedActivity = React.useRef(false);
  const retryRef = React.useRef<ReturnType<typeof useConnectionRetry> | null>(
    null,
  );

  React.useEffect(() => {
    setSessionId(null);
    setValidation(null);
  }, [host?.id]);

  const validate = async (sid: string, clearAfter: boolean) => {
    setSessionId(sid);
    setValidating(true);
    try {
      const result = await docker.validate(sid);
      setValidation(result);
      if (!result.available) {
        addLog({
          type: "error",
          stage: "validation",
          message: result.error || t("docker.error"),
          details: result.code
            ? t("docker.errorCode", { code: result.code })
            : undefined,
        });
        // A missing CLI or missing rights won't fix itself by retrying.
        retryRef.current?.markConnected();
        return;
      }
      if (host?.id && !loggedActivity.current) {
        loggedActivity.current = true;
        logActivity("docker", host.id, hostTitle(host)).catch(() => {
          loggedActivity.current = false;
        });
      }
      if (clearAfter) setTimeout(() => clearLogs(), 1000);
      retryRef.current?.markConnected();
    } finally {
      setValidating(false);
    }
  };

  const apply = async (
    sid: string,
    result: ConnectResult,
    clearAfter: boolean,
  ) => {
    if (result.connectionLogs) setLogs(result.connectionLogs);
    if (result.requires_browser_sign_in) {
      setPrompt({
        kind: "browser",
        sessionId: sid,
        url: result.url || "",
        code: result.code || "",
        label: result.label || "",
      });
      return;
    }
    if (result.requires_totp) {
      if (result.retry) {
        addLog({
          type: "error",
          stage: "auth",
          message: t("docker.totpVerificationFailed"),
        });
      }
      setPrompt({
        kind: "totp",
        sessionId: sid,
        prompt: result.prompt || t("docker.verificationCodePrompt"),
        isPassword: result.isPassword,
      });
      return;
    }
    if (result.status === "passphrase_required") {
      if (triedPassphrase.current) toast.error(t("docker.incorrectPassphrase"));
      setAskPassphrase(true);
      return;
    }
    if (result.status === "verify_required") {
      setAskFactor(true);
      return;
    }
    if (result.status === "auth_required") {
      setAuth(authDialogReasonFor(result.reason, "auth_failed"));
      return;
    }
    setPrompt(null);
    await validate(sid, clearAfter);
  };

  const fail = (error: unknown, fallback: string) => {
    if (error instanceof DockerApiError && error.connectionLogs?.length) {
      setLogs(error.connectionLogs);
    } else {
      addLog({
        type: "error",
        stage: "connection",
        message: error instanceof Error ? error.message : fallback,
      });
    }
    retryRef.current?.markFailed(error);
  };

  const connect = async (credentials?: Credentials) => {
    if (!host?.id) return;
    const sid = newSessionId();
    setConnecting(true);
    try {
      await apply(
        sid,
        await docker.connect(sid, host.id, credentials),
        !credentials,
      );
    } catch (error) {
      fail(error, t("docker.connectionFailed"));
    } finally {
      setConnecting(false);
    }
  };

  const starting = React.useRef(false);
  React.useEffect(() => {
    if (!host?.id || !enabled || starting.current || sessionId) return;
    starting.current = true;
    clearLogs();
    void connect().finally(() => {
      starting.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- connects again only for another host, enable or retry
  }, [host?.id, enabled, retryCount]);

  React.useEffect(() => {
    if (!sessionId) return;
    return () => {
      docker.disconnect(sessionId).catch(() => {});
    };
  }, [sessionId, docker]);

  React.useEffect(() => {
    if (!sessionId || !isVisible) return;
    const timer = setInterval(
      () => docker.keepalive(sessionId).catch(() => {}),
      10 * 60 * 1000,
    );
    return () => clearInterval(timer);
  }, [sessionId, isVisible, docker]);

  const reconnect = () => {
    starting.current = false;
    setSessionId(null);
    setValidation(null);
    clearLogs();
    setRetryCount((count) => count + 1);
  };

  const retry = useConnectionRetry({
    connect: reconnect,
    enabled: enabled && !prompt && !auth && !askPassphrase && !askFactor,
    autoStart: false,
  });
  retryRef.current = retry;

  const answerPrompt = async (
    request: (sid: string) => Promise<ConnectResult>,
    fallback: string,
  ) => {
    if (!prompt) return;
    const sid = prompt.sessionId;
    setPrompt(null);
    setConnecting(true);
    try {
      await apply(sid, await request(sid), false);
    } catch (error) {
      fail(error, fallback);
    } finally {
      setConnecting(false);
    }
  };

  const cancel = () => {
    const sid = prompt?.sessionId;
    setPrompt(null);
    setAuth(null);
    setAskPassphrase(false);
    setAskFactor(false);
    setConnecting(false);
    if (sid) docker.disconnect(sid).catch(() => {});
    onGiveUp();
  };

  return {
    sessionId,
    validation,
    busy: connecting || validating,
    validating,
    retry,
    reconnect,
    prompt,
    auth,
    askPassphrase,
    askFactor,
    factorVerified: () => {
      setAskFactor(false);
      reconnect();
    },
    cancel,
    submitTotp: (code: string) =>
      code
        ? answerPrompt(
            (sid) => docker.answerTotp(sid, code),
            t("docker.totpVerificationFailed"),
          )
        : Promise.resolve(),
    continueBrowser: () =>
      answerPrompt(
        (sid) => docker.continueBrowserSignIn(sid),
        t("docker.browserSignInFailed"),
      ),
    openBrowserUrl: () => {
      if (prompt?.url) window.open(prompt.url, "_blank", "noopener,noreferrer");
    },
    submitAuth: (credentials: {
      password?: string;
      sshKey?: string;
      keyPassword?: string;
    }) => {
      setAuth(null);
      return connect({
        userProvidedPassword: credentials.password,
        userProvidedSshKey: credentials.sshKey,
        userProvidedKeyPassword: credentials.keyPassword,
      });
    },
    submitPassphrase: (passphrase: string) => {
      setAskPassphrase(false);
      triedPassphrase.current = true;
      return connect({ userProvidedKeyPassword: passphrase });
    },
  };
}

export type DockerConnection = ReturnType<typeof useDockerConnection>;
