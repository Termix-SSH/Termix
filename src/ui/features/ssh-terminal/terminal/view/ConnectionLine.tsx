import { useState } from "react";
import { FloatLine } from "@/components/float-line";
import { Button } from "@/components/button";
import { Spinner } from "@/components/spinner";
import { DotFillIcon, SyncIcon, XIcon } from "@/components/icons";
import { useOptionalConnectionLog } from "@/ssh/connection-log/ConnectionLogContext";
import { ConnectionLogList } from "@/ssh/connection-log/ConnectionLogList";
import { useTranslation, useTabs } from "@/app-api";
import { useSessionState } from "./use-session-state";
import type { TerminalSession } from "../session/terminal-session";
import { MAX_RECONNECT_ATTEMPTS } from "../session/session-types";

/**
 * Where a connection is, in one line over the terminal text. Shown while it
 * connects and after it fails; the log opens under it.
 */
export function ConnectionLine({
  session,
  onClose,
  onEditHost,
}: {
  session: TerminalSession;
  onClose?: () => void;
  onEditHost?: () => void;
}) {
  const { t } = useTranslation();
  const tabsApi = useTabs();
  const logs = useOptionalConnectionLog()?.logs ?? [];
  const [logOpen, setLogOpen] = useState(false);
  const st = useSessionState(session, (s) => ({
    isConnected: s.isConnected,
    isConnecting: s.isConnecting,
    error: s.connectionError,
    disconnected: s.showDisconnected,
    attempt: s.reconnectAttempt,
    accessTab: s.accessRequestTab,
    accessVerify: s.accessRequestVerify,
    prompting: !!(s.mfa || s.hostKey || s.passphrase || s.authDialog),
  }));

  const failed = !!st.error || st.disconnected;
  if (st.isConnected || (!st.isConnecting && !failed) || st.prompting) {
    return null;
  }
  const hc = session.props.hostConfig;
  const target = hc.ip
    ? `${hc.username ? `${hc.username}@` : ""}${hc.ip}${hc.port ? `:${hc.port}` : ""}`
    : hc.name || "";
  const lastError = [...logs].reverse().find((entry) => entry.type === "error");
  const reason = st.disconnected
    ? t("terminal.connectionLost")
    : st.error || lastError?.message || t("terminal.connectionFailed");
  const id = typeof hc.id === "number" ? hc.id : undefined;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-[110] flex justify-center p-2">
      <FloatLine
        role="status"
        aria-live="polite"
        data-connection={failed ? "failed" : "connecting"}
        tone={failed ? "error" : "default"}
        className="pointer-events-auto w-dialog max-w-full"
        below={logOpen ? <ConnectionLogList logs={logs} /> : undefined}
      >
        {failed ? (
          <DotFillIcon className="shrink-0 text-error" />
        ) : (
          <Spinner decorative className="shrink-0" />
        )}
        <span
          className="min-w-0 flex-1 truncate"
          title={failed ? reason : target}
        >
          {failed
            ? reason
            : st.attempt > 0
              ? t("terminal.reconnecting", {
                  attempt: st.attempt,
                  max: MAX_RECONNECT_ATTEMPTS,
                })
              : t("terminal.connectingTo", { target })}
        </span>
        {failed && (
          <Button size="sm" onClick={() => session.reconnect()}>
            <SyncIcon />
            {t("terminal.reconnect")}
          </Button>
        )}
        {failed && st.accessTab && (
          <Button
            size="sm"
            onClick={() =>
              tabsApi.openSingletonTab(st.accessTab as string, {
                data: { hostId: id },
              })
            }
          >
            {t(
              st.accessVerify
                ? "terminal.verifyAccess"
                : "terminal.requestAccess",
            )}
          </Button>
        )}
        {failed && !st.accessTab && onEditHost && (
          <Button size="sm" variant="ghost" onClick={onEditHost}>
            {t("terminal.editHost")}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={logOpen}
          onClick={() => setLogOpen((open) => !open)}
        >
          {t("terminal.log")}
        </Button>
        {failed && onClose && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        )}
      </FloatLine>
    </div>
  );
}
