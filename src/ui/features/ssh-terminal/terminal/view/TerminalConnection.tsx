import { Button } from "@/components/button";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { connectionTarget } from "@/components/connection/connection-status";
import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import { ShieldIcon } from "@/components/icons";
import { useShellHosts } from "@/registry/shell-bridge";
import { useTranslation, useTabs } from "@/app-api";
import { useSessionState } from "./use-session-state";
import type { TerminalSession } from "../session/terminal-session";
import { MAX_RECONNECT_ATTEMPTS } from "../session/session-types";

/**
 * The shared connection screen over the terminal while it connects and after
 * it fails. It sits over the text, so output from before a drop stays.
 */
export function TerminalConnection({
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
  const { hosts, loaded } = useShellHosts();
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

  const status = st.error
    ? "error"
    : st.disconnected
      ? "disconnected"
      : st.isConnecting
        ? "connecting"
        : null;
  if (st.isConnected || !status || st.prompting) return null;
  const hc = session.props.hostConfig;
  const id = typeof hc.id === "number" ? hc.id : undefined;
  const accessTab = st.accessTab;
  const gone = !!id && loaded && !hosts.some((host) => host.id === String(id));

  return (
    <ConnectionScreen
      overlay
      status={status}
      host={hc.name || hc.ip}
      detail={session.props.link?.detail ?? connectionTarget(hc)}
      errorDetail={st.error}
      disconnectedMessage={t(gone ? "connection.hostGone" : "connection.lost")}
      attempt={status === "connecting" ? st.attempt : 0}
      maxAttempts={MAX_RECONNECT_ATTEMPTS}
      onManualRetry={() => session.reconnect()}
      onEditHost={accessTab ? undefined : onEditHost}
      noAnswerAction={!accessTab && !!id && <WakeButton hostId={id} />}
      checkAction={!accessTab && <CheckButton hostId={id} />}
      onClose={onClose}
      extraActions={
        accessTab ? (
          <Button
            onClick={() =>
              tabsApi.openSingletonTab(accessTab, { data: { hostId: id } })
            }
          >
            <ShieldIcon />
            {t(
              st.accessVerify
                ? "terminal.verifyAccess"
                : "terminal.requestAccess",
            )}
          </Button>
        ) : undefined
      }
    />
  );
}
