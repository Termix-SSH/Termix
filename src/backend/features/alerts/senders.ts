import type { ChannelType } from "../../../types/alerts/types.js";
import { readTextLimited } from "../../utils/read-limited.js";
import { isPrivateRefusal } from "../../network/safe-outbound-fetch.js";
import { CHANNELS } from "./channels/index.js";
import type {
  ChannelConfig,
  OutgoingAlert,
  Post,
  SenderDeps,
} from "./channels/types.js";
import { HttpError, MAX_REPLY_BYTES } from "./channels/values.js";
import { DeviceGoneError } from "./channels/mobile.js";

/** What is wrong with a channel's config, or null when it can be saved. */
export function validateChannelConfig(
  type: ChannelType,
  config: ChannelConfig,
): string | null {
  return CHANNELS[type].check(config);
}

/**
 * Sends one alert to one channel and throws on failure, so the caller can say
 * which channel failed. Private and loopback targets need both the channel's
 * allowPrivateNetwork opt-in and an exact host in the admin allowlist.
 */
export async function sendToChannel(
  channel: { type: ChannelType; config: ChannelConfig },
  alert: OutgoingAlert,
  deps: SenderDeps,
): Promise<void> {
  const { config } = channel;
  const post: Post = async (url, init) => {
    const response = await deps.fetch(url, {
      ...init,
      timeoutMs: 30_000,
      allowPrivateHosts:
        config.allowPrivateNetwork === true
          ? await deps.privateAllowlist()
          : [],
    });
    if (!response.ok) {
      const detail = await readTextLimited(response, MAX_REPLY_BYTES).catch(
        () => "",
      );
      throw new HttpError(
        response.status,
        `HTTP ${response.status} ${response.statusText}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
      );
    }
    // Unread, the answer would hold its connection open.
    await response.body?.cancel().catch(() => undefined);
  };
  try {
    await CHANNELS[channel.type].send(config, alert, { post, deps });
  } catch (error) {
    throw withoutSecrets(error, channel);
  }
}

/** The parts of a channel's config that nobody should read in an error. */
function secretsOf(channel: {
  type: ChannelType;
  config: ChannelConfig;
}): string[] {
  const { config, type } = channel;
  const found: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string" && value.length >= 6) found.push(value);
  };
  for (const key of CHANNELS[type].secrets) {
    const value = config[key];
    add(value);
    if (typeof value !== "string" || !URL.canParse(value)) continue;
    // A service may answer with only the part of the address that matters.
    const url = new URL(value);
    for (const part of url.pathname.split("/")) {
      if (part.length >= 12) add(part);
    }
    for (const part of url.searchParams.values()) add(part);
  }
  if (config.headers && typeof config.headers === "object") {
    Object.values(config.headers).forEach(add);
  }
  // Longest first, so a part never leaves the rest of its whole behind.
  return found.sort((a, b) => b.length - a.length);
}

/**
 * Errors are stored and shown, and services like to quote the request back.
 */
function withoutSecrets(
  error: unknown,
  channel: { type: ChannelType; config: ChannelConfig },
): unknown {
  if (!(error instanceof Error)) return error;
  const secrets = secretsOf(channel);
  for (const target of [error, (error as { cause?: unknown }).cause]) {
    if (!(target instanceof Error)) continue;
    let message = target.message;
    for (const secret of secrets)
      message = message.replaceAll(secret, "[hidden]");
    if (message !== target.message) {
      Object.defineProperty(target, "message", {
        value: message,
        configurable: true,
      });
    }
  }
  return error;
}

const BUSY_STATUS = new Set([408, 425, 429]);
/** nodemailer's words for a server it could not talk to. */
const MAIL_NETWORK = new Set([
  "ECONNECTION",
  "ECONNREFUSED",
  "ECONNRESET",
  "EDNS",
  "ESOCKET",
  "ETIMEDOUT",
]);

/**
 * Worth another try later: the other end was busy, down or out of reach. A
 * refused token or a bad address would fail the same way again.
 */
export function isTransient(error: unknown): boolean {
  if (!(error instanceof Error) || error instanceof DeviceGoneError) {
    return false;
  }
  if (error instanceof HttpError) {
    return BUSY_STATUS.has(error.status) || error.status >= 500;
  }
  const { code, responseCode } = error as {
    code?: unknown;
    responseCode?: unknown;
  };
  if (typeof responseCode === "number") {
    return responseCode >= 400 && responseCode < 500;
  }
  if (typeof code === "string" && MAIL_NETWORK.has(code)) return true;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  const { cause } = error as { cause?: unknown };
  const reason = cause instanceof Error ? cause.message : "";
  return (
    /^fetch failed$/i.test(error.message) &&
    !/destination|not allowed/i.test(reason)
  );
}

/**
 * A send failure in words a user can act on. undici hides the real reason
 * behind "fetch failed", with the cause holding what went wrong.
 */
export function describeSendError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  const reason = cause instanceof Error ? cause.message : "";
  if (isPrivateRefusal(error)) {
    return "This address is on a private network. Turn on Allow a private network address for the channel, and ask an admin to add the host to Allowed private notification hosts.";
  }
  return reason && /^fetch failed$/i.test(error.message)
    ? `Could not reach the address: ${reason}`
    : error.message;
}
