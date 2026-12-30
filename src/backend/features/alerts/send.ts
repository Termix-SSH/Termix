import type { DeliveryResult } from "../../../types/alerts/types.js";
import type { DeliverableChannel } from "./repository.js";
import { DeviceGoneError } from "./channels/mobile.js";
import type { OutgoingAlert, SenderDeps } from "./channels/types.js";
import {
  describeSendError,
  isTransient,
  sendToChannel,
} from "./senders.js";
import { countAlert } from "../../metrics/registry.js";
import { mapLimit } from "../../utils/limiter.js";

const AT_ONCE = 8;

/**
 * Sends to each channel and reports how each one went. onGone hears about
 * phones and browsers that no longer take pushes.
 */
export async function deliverToChannels(
  targets: DeliverableChannel[],
  alert: OutgoingAlert,
  senders: SenderDeps,
  onGone?: (channel: DeliverableChannel) => Promise<void>,
): Promise<DeliveryResult[]> {
  // Side by side, so a channel that never answers can't hold up the others.
  return mapLimit(targets, AT_ONCE, async (channel) => {
    const { id: channelId, name } = channel;
    if (!channel.config) {
      return {
        channelId,
        name,
        ok: false,
        error: "Channel needs to be saved again before it can send",
      };
    }
    try {
      await sendToChannel(
        { type: channel.type, config: channel.config },
        alert,
        senders,
      );
      countAlert(channel.type, true);
      return { channelId, name, ok: true };
    } catch (error) {
      countAlert(channel.type, false);
      if (error instanceof DeviceGoneError && onGone) {
        await onGone(channel).catch(() => undefined);
      }
      return {
        channelId,
        name,
        ok: false,
        error: describeSendError(error),
        ...(isTransient(error) ? { retry: true } : {}),
      };
    }
  });
}
