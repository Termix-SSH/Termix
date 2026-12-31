import type React from "react";
import { useTranslation } from "react-i18next";
import { useDelayedBusy } from "@/components/use-delayed-busy";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/components/section-card";
import { useOptionalConnectionLog } from "@/components/connection/use-connection-log";
import { useSurfaceClose } from "@/components/surface/surface-hooks";
import type { LogEntry } from "@/types/connection-log";
import type { ConnectionStatus } from "@/components/connection/connection-status";
import {
  connectionFailure,
  connectionHeadings,
  connectionPhase,
  type ConnectionPhase,
} from "@/components/connection/connection-screen-state";
import {
  ConnectionActions,
  ConnectionDetails,
  ConnectionLogBlock,
  ConnectionMark,
  RetryCountdown,
} from "@/components/connection/ConnectionScreenParts";

interface ConnectionUnavailable {
  title: string;
  hint?: string;
  /** Another way forward, like opening the host editor. */
  action?: React.ReactNode;
}

export interface ConnectionScreenProps {
  status: ConnectionStatus;
  /** The host's name, the card's title. */
  host?: string;
  /** What it is doing while no log line says more, or the title without a host. */
  message?: string;
  /** The line under the title, usually user@host:port. */
  detail?: string;
  /** The reason it failed. Falls back to the last error in the log. */
  errorDetail?: string | null;
  /** Shown instead of a failure when the feature cannot run here. */
  unavailable?: ConnectionUnavailable | null;
  backgroundColor?: string;
  /**
   * Over a live view (a terminal that dropped, a remote screen): only the
   * card covers it, so the output around it can still be read.
   */
  overlay?: boolean;
  attempt?: number;
  maxAttempts?: number;
  nextRetryInMs?: number | null;
  onManualRetry?: () => void;
  onEditHost?: () => void;
  /** Offered first when the host's key has to be checked in a terminal. */
  onOpenTerminal?: () => void;
  /** Shown only when the host did not answer, like Wake. */
  noAnswerAction?: React.ReactNode;
  /** Shown when the network may be why, like Check connection. */
  checkAction?: React.ReactNode;
  /** Headline when it was up and dropped, like connection.lost. */
  disconnectedMessage?: string;
  /** Overrides closing the tab this sits in. False hides the button. */
  onClose?: (() => void) | false;
  extraActions?: React.ReactNode;
  emptyState?: React.ReactNode;
  className?: string;
}

/**
 * The one screen every connection shows until it is up: the host, where the
 * connection is, Retry, Edit host, Cancel or Close, and the connection log.
 */
export function ConnectionScreen({
  status,
  host,
  message,
  errorDetail,
  unavailable,
  backgroundColor,
  overlay = false,
  attempt = 0,
  nextRetryInMs = null,
  disconnectedMessage,
  emptyState,
  className,
  ...card
}: ConnectionScreenProps) {
  const { t } = useTranslation();
  const logs = useOptionalConnectionLog()?.logs;
  const phase = connectionPhase({
    status,
    unavailable,
    attempt,
    nextRetryInMs,
  });
  // A quick connection never shows the card.
  const shown = useDelayedBusy(phase.connecting) || !phase.connecting;

  if (phase.up && !emptyState) return null;

  const { title, headline } = connectionHeadings(
    {
      phase,
      status,
      unavailable,
      host,
      message,
      disconnectedMessage,
      logs,
    },
    t,
  );
  const failure = connectionFailure(errorDetail, logs, t);
  const reason = phase.failed ? failure.reason : null;

  return (
    <div
      data-slot="connection-screen"
      data-status={unavailable ? "unavailable" : status}
      data-check-bg={overlay ? "skip" : undefined}
      className={cn(
        "absolute inset-0 z-[100] flex flex-col overflow-auto p-6",
        overlay && "pointer-events-none",
        className,
      )}
      style={{
        backgroundColor: overlay
          ? undefined
          : backgroundColor || "var(--tmx-content)",
      }}
    >
      {/* Read out alone: the log and the countdown would never stop talking. */}
      <p role="status" className="sr-only">
        {shown &&
          !emptyState &&
          [title, headline, reason].filter(Boolean).join(". ")}
      </p>
      {emptyState ? (
        <div className="m-auto">{emptyState}</div>
      ) : (
        shown && (
          <ConnectionCard
            {...card}
            status={status}
            phase={phase}
            logs={logs}
            title={title}
            headline={headline}
            reason={reason}
            code={failure.code}
            needsKey={failure.needsKey}
            unavailable={unavailable}
            attempt={attempt}
            nextRetryInMs={nextRetryInMs}
          />
        )
      )}
    </div>
  );
}

type CardProps = Pick<
  ConnectionScreenProps,
  | "status"
  | "detail"
  | "unavailable"
  | "maxAttempts"
  | "onManualRetry"
  | "onEditHost"
  | "onOpenTerminal"
  | "noAnswerAction"
  | "checkAction"
  | "onClose"
  | "extraActions"
> & {
  phase: ConnectionPhase;
  logs: LogEntry[] | undefined;
  title: string;
  headline: string | null;
  reason: string | null;
  code: ReturnType<typeof connectionFailure>["code"];
  needsKey: boolean;
  attempt: number;
  nextRetryInMs: number | null;
};

function ConnectionCard({
  status,
  phase,
  logs,
  title,
  headline,
  reason,
  code,
  needsKey,
  detail,
  unavailable,
  attempt,
  maxAttempts = 0,
  nextRetryInMs,
  onManualRetry,
  onEditHost,
  onOpenTerminal,
  noAnswerAction,
  checkAction,
  onClose,
  extraActions,
}: CardProps) {
  const surfaceClose = useSurfaceClose();
  const { connecting, failed, retrying } = phase;
  const busy = connecting || retrying;
  const showLog = !unavailable && (!!logs?.length || connecting || failed);

  return (
    <SectionCard
      className="pointer-events-auto m-auto w-dialog max-w-full shrink-0"
      icon={<ConnectionMark state={markOf(!!unavailable, busy)} />}
      title={title}
    >
      <ConnectionDetails
        detail={detail}
        headline={headline}
        hint={unavailable?.hint}
        reason={reason}
        countdown={
          attempt > 0 &&
          busy && (
            <RetryCountdown
              nextRetryInMs={nextRetryInMs}
              attempt={attempt}
              maxAttempts={maxAttempts}
            />
          )
        }
      />
      <ConnectionActions
        status={status}
        phase={phase}
        code={code}
        onOpenTerminal={failed && needsKey ? onOpenTerminal : undefined}
        onManualRetry={onManualRetry}
        onEditHost={onEditHost}
        unavailableAction={unavailable?.action}
        noAnswerAction={noAnswerAction}
        checkAction={checkAction}
        extraActions={extraActions}
        onClose={onClose === false ? null : (onClose ?? surfaceClose ?? null)}
      />
      {showLog && (
        <ConnectionLogBlock
          logs={logs ?? []}
          failed={failed}
          connecting={connecting}
        />
      )}
    </SectionCard>
  );
}

function markOf(unavailable: boolean, busy: boolean) {
  if (unavailable) return "unavailable";
  return busy ? "busy" : "failed";
}
