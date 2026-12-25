import type { ChannelType } from "../../../types/alerts/types.js";
import { readTextLimited } from "../../utils/read-limited.js";
import { CHANNELS } from "./channels/index.js";
import type {
  ChannelConfig,
  OutgoingAlert,
  Post,
  SenderDeps,
} from "./channels/types.js";
import { MAX_REPLY_BYTES } from "./channels/values.js";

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
      throw new Error(
        `HTTP ${response.status} ${response.statusText}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
      );
    }
  };
  await CHANNELS[channel.type].send(config, alert, { post, deps });
}

/**
 * A send failure in words a user can act on. undici hides the real reason
 * behind "fetch failed", with the cause holding what went wrong.
 */
export function describeSendError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  const reason = cause instanceof Error ? cause.message : "";
  if (/private destinations/i.test(reason || error.message)) {
    return "This address is on a private network. Turn on Allow a private network address for the channel, and ask an admin to add the host to Allowed private notification hosts.";
  }
  return reason && /^fetch failed$/i.test(error.message)
    ? `Could not reach the address: ${reason}`
    : error.message;
}
