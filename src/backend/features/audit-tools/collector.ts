/** Where audit entries go, and one delivery to it. */

import type { PluginAuditEntry } from "../../plugins/sdk/backend.js";
import { isRedactedSecret } from "../../plugins/sdk/settings.js";
import { safeOutboundFetch } from "../../network/safe-outbound-fetch.js";

export const FORWARD_URL_ENV = "AUDIT_LOG_FORWARD_URL";
export const FORWARD_TOKEN_ENV = "AUDIT_LOG_FORWARD_TOKEN";
const TIMEOUT_MS = 5000;

export interface Collector {
  url: string;
  token?: string;
  allowPrivate: boolean;
  source: "settings" | "env";
}

export type DeliveryError =
  | "denied"
  | "status"
  | "timeout"
  | "not_found"
  | "unreachable"
  | "tls"
  | "private"
  | "invalid";

export interface DeliveryFailure {
  code: DeliveryError;
  /** The HTTP status, when the collector answered. */
  status?: number;
}

/** For the server log and alerts. The app has its own translated text. */
export function describeFailure({ code, status }: DeliveryFailure): string {
  switch (code) {
    case "denied":
      return `the collector refused the token (HTTP ${status})`;
    case "status":
      return `the collector answered with HTTP ${status}`;
    case "timeout":
      return "the collector did not answer in time";
    case "not_found":
      return "the collector's name was not found";
    case "tls":
      return "the collector's certificate is not trusted";
    case "private":
      return "the collector is on a private address, which is not allowed";
    case "invalid":
      return "the collector address is not valid";
    default:
      return "the collector could not be reached";
  }
}

export function parseCollectorUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/** One JSON object per entry, the same shape as the NDJSON export. */
export function forwardPayload(
  entry: Partial<PluginAuditEntry>,
): Record<string, unknown> {
  return {
    // The chain hash lets the collector keep its own copy of the newest one.
    id: entry.id ?? null,
    hash: entry.hash ?? null,
    prevHash: entry.prevHash ?? null,
    timestamp: entry.timestamp,
    userId: entry.userId ?? null,
    username: entry.username,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId ?? null,
    resourceName: entry.resourceName ?? null,
    success: entry.success,
    ipAddress: entry.ipAddress ?? null,
    userAgent: entry.userAgent ?? null,
    errorMessage: entry.errorMessage ?? null,
    details: entry.details ?? null,
  };
}

const NOT_FOUND = new Set(["ENOTFOUND", "EAI_AGAIN", "ENODATA"]);

function failureOf(error: unknown): DeliveryFailure {
  for (
    let current = error, depth = 0;
    current instanceof Error && depth < 5;
    current = current.cause, depth += 1
  ) {
    const code = String((current as NodeJS.ErrnoException).code ?? "");
    if (current.name === "AbortError" || /TIMEOUT|ETIMEDOUT/.test(code)) {
      return { code: "timeout" };
    }
    if (/not allowed$/.test(current.message)) return { code: "private" };
    if (
      current.message === "Invalid outbound URL" ||
      code === "ERR_INVALID_URL"
    ) {
      return { code: "invalid" };
    }
    if (NOT_FOUND.has(code)) return { code: "not_found" };
    if (/CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS|ERR_SSL|EPROTO/.test(code)) {
      return { code: "tls" };
    }
  }
  return { code: "unreachable" };
}

/** Posts one entry. Never throws: null means the collector has it. */
export async function deliver(
  collector: Collector,
  entry: Partial<PluginAuditEntry>,
  signal?: AbortSignal,
): Promise<DeliveryFailure | null> {
  const url = parseCollectorUrl(collector.url);
  if (!url) return { code: "invalid" };
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await safeOutboundFetch(
      url.toString(),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-ndjson",
          ...(collector.token
            ? { Authorization: `Bearer ${collector.token}` }
            : {}),
        },
        body: `${JSON.stringify(forwardPayload(entry))}\n`,
        // Never followed: the token would go along to wherever it points.
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      },
      collector.allowPrivate ? [url.hostname.replace(/^\[|\]$/g, "")] : [],
    );
    // The body is not needed; free the connection.
    void response.body?.cancel().catch(() => {});
    if (response.ok) return null;
    const { status } = response;
    return {
      code: status === 401 || status === 403 ? "denied" : "status",
      status,
    };
  } catch (error) {
    if (timeout.aborted) return { code: "timeout" };
    return failureOf(error);
  }
}

export interface CollectorSettings {
  url: string;
  token: string;
  allowPrivate: boolean;
}

/** An address saved in Termix wins over the deployment variable. */
export function chooseCollector(
  saved: CollectorSettings,
  env: NodeJS.ProcessEnv,
): Collector | null {
  const { allowPrivate } = saved;
  if (saved.url) {
    return {
      url: saved.url,
      allowPrivate,
      source: "settings",
      ...(saved.token ? { token: saved.token } : {}),
    };
  }
  const url = env[FORWARD_URL_ENV]?.trim();
  if (!url) return null;
  const token = env[FORWARD_TOKEN_ENV]?.trim();
  return { url, allowPrivate, source: "env", ...(token ? { token } : {}) };
}

/** The saved token only ever goes to the server it was saved for. */
export function sameServer(a: string, b: string): boolean {
  const one = parseCollectorUrl(a);
  const two = parseCollectorUrl(b);
  return !!one && !!two && one.origin === two.origin;
}

/** Checks a settings save. Returns field key to message. */
export function checkSettings(
  values: Record<string, unknown>,
  saved: Pick<CollectorSettings, "url" | "token">,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const typed =
    values.token !== undefined && !isRedactedSecret(values.token)
      ? String(values.token ?? "").trim()
      : null;
  if (typed && !/^[\x21-\x7e]+$/.test(typed)) {
    errors.token = "A token can't have spaces or special characters";
  }
  if (values.url !== undefined) {
    const url = String(values.url ?? "").trim();
    if (url && !parseCollectorUrl(url)) {
      errors.url = "Enter an http or https address without a login in it";
    } else if (
      url &&
      saved.token &&
      typed === null &&
      !sameServer(url, saved.url)
    ) {
      errors.token = "Type the token again for the new address";
    }
  }
  return errors;
}
