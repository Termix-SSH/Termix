import type { DeliveryResult } from "../../../types/alerts/types.js";
import type { DeliverableChannel } from "./repository.js";
import { DeviceGoneError } from "./channels/mobile.js";
import type { OutgoingAlert, SenderDeps } from "./channels/types.js";
import { describeSendError, sendToChannel } from "./senders.js";
import { countAlert } from "../../metrics/registry.js";

/**
 * Sends to each channel and reports how each one went. onGone hears about
 * phones that no longer take pushes, so their channel can be turned off.
 */
export async function deliverToChannels(
  targets: DeliverableChannel[],
  alert: OutgoingAlert,
  senders: SenderDeps,
  onGone?: (channelId: number) => Promise<void>,
): Promise<DeliveryResult[]> {
  const results: DeliveryResult[] = [];
  for (const channel of targets) {
    if (!channel.config) {
      results.push({
        channelId: channel.id,
        name: channel.name,
        ok: false,
        error: "Channel needs to be saved again before it can send",
      });
      continue;
    }
    try {
      await sendToChannel(
        { type: channel.type, config: channel.config },
        alert,
        senders,
      );
      countAlert(channel.type, true);
      results.push({ channelId: channel.id, name: channel.name, ok: true });
    } catch (error) {
      countAlert(channel.type, false);
      if (error instanceof DeviceGoneError && onGone) {
        await onGone(channel.id).catch(() => undefined);
      }
      results.push({
        channelId: channel.id,
        name: channel.name,
        ok: false,
        error: describeSendError(error),
      });
    }
  }
  return results;
}
