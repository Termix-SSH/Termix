import type { TFunction } from "i18next";
import type { LogEntry } from "@/types/connection-log";
import {
  connectionReasonCode,
  needsKeyCheck,
} from "@/components/connection/connection-reason";
import {
  connectionReason,
  connectionStage,
  type ConnectionStatus,
} from "@/components/connection/connection-status";

interface StateInput {
  status: ConnectionStatus;
  unavailable?: { title: string } | null;
  attempt: number;
  nextRetryInMs: number | null;
}

/** Which of its faces the connection screen shows. */
export function connectionPhase({
  status,
  unavailable,
  attempt,
  nextRetryInMs,
}: StateInput) {
  if (unavailable) {
    return {
      up: false,
      connecting: false,
      failed: false,
      retrying: false,
      stopped: true,
    };
  }
  const connecting = status === "connecting";
  const failed = status === "error" || status === "disconnected";
  return {
    up: status === "connected",
    connecting,
    failed,
    retrying:
      status === "error" && attempt > 0 && !!nextRetryInMs && nextRetryInMs > 0,
    stopped: failed,
  };
}

export type ConnectionPhase = ReturnType<typeof connectionPhase>;

/** Why it failed, from what the caller knows and the errors in the log. */
export function connectionFailure(
  errorDetail: string | null | undefined,
  logs: LogEntry[] | undefined,
  t: TFunction,
) {
  const errors = [...(logs ?? [])]
    .reverse()
    .filter((entry) => entry.type === "error")
    .map((entry) => entry.message);
  const texts = [errorDetail, ...errors];
  const code = connectionReasonCode(texts);
  return {
    code,
    reason: code
      ? t(`connection.reason.${code}`)
      : connectionReason(errorDetail || errors[0]),
    needsKey: needsKeyCheck(texts),
  };
}

/** The card's title, and the line under it saying where the connection is. */
export function connectionHeadings(
  input: {
    phase: ConnectionPhase;
    status: ConnectionStatus;
    unavailable?: { title: string } | null;
    host?: string;
    message?: string;
    disconnectedMessage?: string;
    logs: LogEntry[] | undefined;
  },
  t: TFunction,
) {
  const { unavailable, host, message } = input;
  const headline = headlineOf(input, t);
  const title = host || (unavailable ? unavailable.title : message) || headline;
  return { title, headline: headline === title ? null : headline };
}

function headlineOf(
  {
    phase,
    status,
    unavailable,
    message,
    disconnectedMessage,
    logs,
  }: Parameters<typeof connectionHeadings>[0],
  t: TFunction,
): string {
  if (unavailable) return unavailable.title;
  if (phase.retrying) return t("connection.failedRetrying");
  if (status === "disconnected" && disconnectedMessage)
    return disconnectedMessage;
  if (phase.failed) return t("connection.failed");
  const stage = connectionStage(logs);
  if (stage) return t(`connection.stage.${stage}`);
  return message || t("connection.stage.connecting");
}
