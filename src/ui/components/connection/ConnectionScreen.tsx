import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/spinner";
import { useDelayedBusy } from "@/components/use-delayed-busy";
import { cn } from "@/lib/utils";
import { Button } from "@/components/button";
import { PencilIcon, SyncIcon, TerminalIcon } from "@/components/icons";
import { AdvancedBlock, SectionCard } from "@/components/section-card";
import { ConnectionLog } from "@/components/connection/ConnectionLog";
import { useOptionalConnectionLog } from "@/components/connection/use-connection-log";
import { useSurfaceClose } from "@/components/surface/surface-hooks";
import {
  connectionReason,
  connectionReasonCode,
  connectionStage,
  needsKeyCheck,
  type ConnectionReasonCode,
  type ConnectionStatus,
} from "@/components/connection/connection-status";

/** Failures of the login itself, which no look at the network explains. */
const LOGIN = new Set<ConnectionReasonCode>([
  "auth",
  "hostKeyType",
  "algorithms",
]);

/** Failures only a host that is up gives. */
const ANSWERED = new Set<ConnectionReasonCode>([
  "auth",
  "refused",
  "reset",
  "hostKeyType",
  "algorithms",
]);

interface ConnectionUnavailable {
  title: string;
  hint?: string;
  /** Another way forward, like opening the host editor. */
  action?: React.ReactNode;
}

function isOneOf(
  codes: Set<ConnectionReasonCode>,
  code: ConnectionReasonCode | null | undefined,
) {
  return !!code && codes.has(code);
}

function CheckAction({
  code,
  checkKey,
  children,
}: {
  code: ConnectionReasonCode | null | undefined;
  checkKey: boolean;
  children: React.ReactNode;
}) {
  return checkKey || isOneOf(LOGIN, code) ? null : children;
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
  detail,
  errorDetail,
  unavailable,
  backgroundColor,
  overlay = false,
  attempt = 0,
  maxAttempts = 0,
  nextRetryInMs = null,
  onManualRetry,
  onEditHost,
  onOpenTerminal,
  noAnswerAction,
  checkAction,
  disconnectedMessage,
  onClose,
  extraActions,
  emptyState,
  className,
}: ConnectionScreenProps) {
  const { t } = useTranslation();
  const surfaceClose = useSurfaceClose();
  const logs = useOptionalConnectionLog()?.logs;
  const close = onClose === false ? null : (onClose ?? surfaceClose);
  const up = status === "connected" && !unavailable;
  const connecting = status === "connecting" && !unavailable;
  const failed =
    !unavailable && (status === "error" || status === "disconnected");
  const retrying =
    status === "error" && attempt > 0 && !!nextRetryInMs && nextRetryInMs > 0;
  const busy = connecting || retrying;
  // A quick connection never shows the card.
  const shown = useDelayedBusy(connecting) || !connecting;
  const [logOpen, setLogOpen] = useState<boolean | null>(null);

  if (up && !emptyState) return null;

  const errors = [...(logs ?? [])]
    .reverse()
    .filter((entry) => entry.type === "error")
    .map((entry) => entry.message);
  const code = connectionReasonCode([errorDetail, ...errors]);
  const reason = code
    ? t(`connection.reason.${code}`)
    : connectionReason(errorDetail || errors[0]);
  const checkKey =
    failed && !!onOpenTerminal && needsKeyCheck([errorDetail, ...errors]);
  const stage = connectionStage(logs);

  let headline: string;
  if (unavailable) headline = unavailable.title;
  else if (retrying) headline = t("connection.failedRetrying");
  else if (status === "disconnected" && disconnectedMessage)
    headline = disconnectedMessage;
  else if (failed) headline = t("connection.failed");
  else if (stage) headline = t(`connection.stage.${stage}`);
  else headline = message || t("connection.stage.connecting");

  const title = host || (unavailable ? unavailable.title : message) || headline;
  const showHeadline = headline !== title;
  const stopped = failed || !!unavailable;
  const showCountdown = attempt > 0 && busy;
  const showLog = !unavailable && (!!logs?.length || connecting || failed);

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
          [title, showHeadline && headline, failed && reason]
            .filter(Boolean)
            .join(". ")}
      </p>
      {emptyState ? (
        <div className="m-auto">{emptyState}</div>
      ) : (
        shown && (
          <SectionCard
            className="pointer-events-auto m-auto w-dialog max-w-full shrink-0"
            icon={
              <ConnectionMark
                state={unavailable ? "unavailable" : busy ? "busy" : "failed"}
              />
            }
            title={title}
          >
            {(detail ||
              showHeadline ||
              (failed && reason) ||
              showCountdown ||
              unavailable?.hint) && (
              <div className="flex flex-col gap-1">
                {detail && (
                  <p className="truncate font-mono text-small text-fg-dim">
                    {detail}
                  </p>
                )}
                {showHeadline && (
                  <p className="text-normal text-fg">{headline}</p>
                )}
                {unavailable?.hint && (
                  <p className="text-small text-fg-dim">{unavailable.hint}</p>
                )}
                {failed && reason && (
                  <p className="line-clamp-3 break-words text-small text-error">
                    {reason}
                  </p>
                )}
                {showCountdown && (
                  <p className="text-small tabular-nums text-fg-dim">
                    {nextRetryInMs && nextRetryInMs > 0
                      ? t("connection.retryingIn", {
                          seconds: Math.ceil(nextRetryInMs / 1000),
                          attempt,
                          max: maxAttempts,
                        })
                      : t("connection.retryingNow", {
                          attempt,
                          max: maxAttempts,
                        })}
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {checkKey && (
                <Button variant="primary" onClick={onOpenTerminal}>
                  <TerminalIcon />
                  {t("connection.openTerminal")}
                </Button>
              )}
              {stopped && onManualRetry && (
                <Button
                  variant={checkKey ? undefined : "primary"}
                  onClick={onManualRetry}
                >
                  <SyncIcon />
                  {retrying
                    ? t("connection.retryNow")
                    : status === "disconnected"
                      ? t("connection.reconnect")
                      : t("connection.retry")}
                </Button>
              )}
              {unavailable?.action}
              {stopped && onEditHost && (
                <Button onClick={onEditHost}>
                  <PencilIcon />
                  {t("connection.editHost")}
                </Button>
              )}
              {failed && !isOneOf(ANSWERED, code) && noAnswerAction}
              {failed && (
                <CheckAction code={code} checkKey={!!checkKey}>
                  {checkAction}
                </CheckAction>
              )}
              {stopped && extraActions}
              {close && (
                <Button variant="ghost" className="ms-auto" onClick={close}>
                  {stopped ? t("connection.close") : t("connection.cancel")}
                </Button>
              )}
            </div>

            {showLog && (
              <AdvancedBlock
                title={
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {t("connection.logTitle")}
                    {!!logs?.length && (
                      <span className="tabular-nums text-small font-normal text-fg-dim">
                        {logs.length}
                      </span>
                    )}
                  </span>
                }
                open={logOpen ?? failed}
                onOpenChange={setLogOpen}
              >
                <ConnectionLog logs={logs ?? []} waiting={connecting} />
              </AdvancedBlock>
            )}
          </SectionCard>
        )
      )}
    </div>
  );
}

/** A spinner while working, a still ring with a dot once it stops. */
function ConnectionMark({
  state,
}: {
  state: "busy" | "failed" | "unavailable";
}) {
  if (state === "busy") return <Spinner decorative />;
  return (
    <span className="relative flex size-icon" aria-hidden="true">
      <svg viewBox="0 0 16 16" className="size-full">
        <circle
          cx="8"
          cy="8"
          r="6.5"
          fill="none"
          strokeWidth="1.5"
          className="stroke-line"
        />
      </svg>
      <span
        className={cn(
          "absolute inset-0 m-auto size-1 rounded-pill",
          state === "failed" ? "bg-error" : "bg-fg-dim",
        )}
      />
    </span>
  );
}
