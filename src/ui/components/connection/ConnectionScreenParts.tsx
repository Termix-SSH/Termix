import type { ConnectionReasonCode } from "@/components/connection/connection-reason";
import type React from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/spinner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/button";
import { PencilIcon, SyncIcon, TerminalIcon } from "@/components/icons";
import { AdvancedBlock } from "@/components/section-card";
import { ConnectionLog } from "@/components/connection/ConnectionLog";
import type { LogEntry } from "@/types/connection-log";
import type { ConnectionStatus } from "@/components/connection/connection-status";
import type { ConnectionPhase } from "@/components/connection/connection-screen-state";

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

function isOneOf(
  codes: Set<ConnectionReasonCode>,
  code: ConnectionReasonCode | null | undefined,
) {
  return !!code && codes.has(code);
}

/** The lines between the title and the buttons, when there are any. */
export function ConnectionDetails({
  detail,
  headline,
  hint,
  reason,
  countdown,
}: {
  detail?: string;
  headline: string | null;
  hint?: string;
  reason: string | null;
  countdown: React.ReactNode;
}) {
  if (!detail && !headline && !hint && !reason && !countdown) return null;
  return (
    <div className="flex flex-col gap-1">
      {detail && (
        <p className="truncate font-mono text-small text-fg-dim">{detail}</p>
      )}
      {headline && <p className="text-normal text-fg">{headline}</p>}
      {hint && <p className="text-small text-fg-dim">{hint}</p>}
      {reason && (
        <p className="line-clamp-3 break-words text-small text-error">
          {reason}
        </p>
      )}
      {countdown}
    </div>
  );
}

export function RetryCountdown({
  nextRetryInMs,
  attempt,
  maxAttempts,
}: {
  nextRetryInMs: number | null;
  attempt: number;
  maxAttempts: number;
}) {
  const { t } = useTranslation();
  const counting = !!nextRetryInMs && nextRetryInMs > 0;
  return (
    <p className="text-small tabular-nums text-fg-dim">
      {counting
        ? t("connection.retryingIn", {
            seconds: Math.ceil(nextRetryInMs / 1000),
            attempt,
            max: maxAttempts,
          })
        : t("connection.retryingNow", { attempt, max: maxAttempts })}
    </p>
  );
}

function retryLabel(status: ConnectionStatus, retrying: boolean) {
  if (retrying) return "connection.retryNow";
  return status === "disconnected"
    ? "connection.reconnect"
    : "connection.retry";
}

/** Retry, the ways out of a failure, then Cancel or Close. */
export function ConnectionActions({
  status,
  phase,
  code,
  onOpenTerminal,
  onManualRetry,
  onEditHost,
  unavailableAction,
  noAnswerAction,
  checkAction,
  extraActions,
  onClose,
}: {
  status: ConnectionStatus;
  phase: ConnectionPhase;
  code: ConnectionReasonCode | null | undefined;
  /** Set only when the host's key has to be checked in a terminal. */
  onOpenTerminal: (() => void) | undefined;
  onManualRetry?: () => void;
  onEditHost?: () => void;
  unavailableAction: React.ReactNode;
  noAnswerAction: React.ReactNode;
  checkAction: React.ReactNode;
  extraActions: React.ReactNode;
  onClose: (() => void) | null;
}) {
  const { t } = useTranslation();
  const { stopped, failed, retrying } = phase;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {onOpenTerminal && (
        <Button variant="primary" onClick={onOpenTerminal}>
          <TerminalIcon />
          {t("connection.openTerminal")}
        </Button>
      )}
      {stopped && onManualRetry && (
        <Button
          variant={onOpenTerminal ? undefined : "primary"}
          onClick={onManualRetry}
        >
          <SyncIcon />
          {t(retryLabel(status, retrying))}
        </Button>
      )}
      {unavailableAction}
      {stopped && onEditHost && (
        <Button onClick={onEditHost}>
          <PencilIcon />
          {t("connection.editHost")}
        </Button>
      )}
      {failed && !isOneOf(ANSWERED, code) && noAnswerAction}
      {failed && !onOpenTerminal && !isOneOf(LOGIN, code) && checkAction}
      {stopped && extraActions}
      {onClose && (
        <Button variant="ghost" className="ms-auto" onClick={onClose}>
          {stopped ? t("connection.close") : t("connection.cancel")}
        </Button>
      )}
    </div>
  );
}

/** The log, open on a failure unless the user chose otherwise. */
export function ConnectionLogBlock({
  logs,
  failed,
  connecting,
}: {
  logs: LogEntry[];
  failed: boolean;
  connecting: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<boolean | null>(null);
  return (
    <AdvancedBlock
      title={
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {t("connection.logTitle")}
          {logs.length > 0 && (
            <span className="tabular-nums text-small font-normal text-fg-dim">
              {logs.length}
            </span>
          )}
        </span>
      }
      open={open ?? failed}
      onOpenChange={setOpen}
    >
      <ConnectionLog logs={logs} waiting={connecting} />
    </AdvancedBlock>
  );
}

/** A spinner while working, a still ring with a dot once it stops. */
export function ConnectionMark({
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
