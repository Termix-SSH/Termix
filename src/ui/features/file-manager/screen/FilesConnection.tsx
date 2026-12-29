import { useState } from "react";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { connectionTarget } from "@/components/connection/connection-status";
import { WakeButton } from "@/features/wake-on-lan/WakeButton";
import { CheckButton } from "@/hosts/check/CheckButton";
import type { SSHHost } from "../host-types";
import type { FilesScreenModel } from "./useFilesScreen";

interface Props {
  screen: FilesScreenModel;
  host: SSHHost;
}

function openTerminal({ props }: FilesScreenModel) {
  return props.onOpenTerminalTab && (() => props.onOpenTerminalTab?.(""));
}

/** Before there is a session: connecting, retrying and what went wrong. */
export function ConnectingScreen({ screen, host }: Props) {
  const { t, isReconnecting, isLoading, hostKeyChanged, setHostKeyChanged } =
    screen.state;
  const { connectRetry, lastConnectionError } = screen.session;
  const status =
    isReconnecting || isLoading
      ? "connecting"
      : hostKeyChanged
        ? "error"
        : connectRetry.status;
  return (
    <div className="h-full w-full flex flex-col relative">
      <ConnectionScreen
        status={status}
        host={host.name || host.ip}
        message={t("fileManager.connecting")}
        detail={connectionTarget(host)}
        errorDetail={lastConnectionError}
        attempt={hostKeyChanged ? 0 : connectRetry.attempt}
        maxAttempts={connectRetry.maxAttempts}
        nextRetryInMs={hostKeyChanged ? null : connectRetry.nextRetryInMs}
        onManualRetry={() => {
          if (hostKeyChanged) {
            setHostKeyChanged(false);
            connectRetry.reset();
          }
          connectRetry.retryNow();
        }}
        onEditHost={screen.props.onEditHost}
        onOpenTerminal={openTerminal(screen)}
        noAnswerAction={
          !hostKeyChanged && !!host.id && <WakeButton hostId={host.id} />
        }
        checkAction={<CheckButton hostId={host.id} hidden={hostKeyChanged} />}
      />
    </div>
  );
}

/**
 * The session dropped: the same screen covers the stale list until it is back,
 * retrying on its own first.
 */
export function DroppedScreen({ screen, host }: Props) {
  // Retry after a drop keeps the connection screen up until it settles.
  const [retrying, setRetrying] = useState(false);
  const { t, sshSessionId, isReconnecting, hasConnectionError } = screen.state;
  const { lastConnectionError, initializeSSHConnection } = screen.session;
  const dropped =
    !!sshSessionId && (isReconnecting || hasConnectionError || retrying);
  if (!dropped) return null;
  return (
    <ConnectionScreen
      status={isReconnecting || retrying ? "connecting" : "disconnected"}
      host={host.name || host.ip}
      detail={connectionTarget(host)}
      errorDetail={lastConnectionError}
      disconnectedMessage={t("connection.lost")}
      onManualRetry={() => {
        setRetrying(true);
        void Promise.resolve(initializeSSHConnection()).finally(() =>
          setRetrying(false),
        );
      }}
      onEditHost={screen.props.onEditHost}
      onOpenTerminal={openTerminal(screen)}
      noAnswerAction={!!host.id && <WakeButton hostId={host.id} />}
      checkAction={<CheckButton hostId={host.id} />}
    />
  );
}
