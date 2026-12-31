/** Forgetting browsers, and channels whose device is gone. */

import type { EndedSessions } from "../../auth/session-ended.js";
import type { AlertsRepository, DeliverableChannel } from "./repository.js";
import { positiveInt } from "./route-values.js";

/** A browser's channel goes with the rule made for it. */
export async function removeBrowser(
  repository: AlertsRepository,
  userId: string,
  channel: Pick<DeliverableChannel, "id" | "config">,
): Promise<void> {
  const ruleId = positiveInt(channel.config?.ruleId);
  if (ruleId) await repository.deleteRule(userId, ruleId);
  await repository.deleteChannel(userId, channel.id);
}

/**
 * The push service said the device is gone. A browser never comes back to the
 * same address, so it is removed; a phone's channel is only turned off.
 */
export async function dropGone(
  repository: AlertsRepository,
  userId: string,
  channel: DeliverableChannel,
): Promise<void> {
  if (channel.type === "webpush") {
    await removeBrowser(repository, userId, channel);
  } else {
    await repository.updateChannel(userId, channel.id, { enabled: false });
  }
}

/** Removes the browsers set up from sign ins that just ended. */
export async function forgetBrowsers(
  repository: AlertsRepository,
  ended: EndedSessions,
): Promise<void> {
  const channels = ended.userId
    ? (await repository.deliverableChannels(ended.userId))
        .filter((channel) => channel.type === "webpush")
        .map((channel) => ({ ...channel, userId: ended.userId as string }))
    : await repository.channelsOfType("webpush");
  for (const channel of channels) {
    const sessionId = channel.config?.sessionId;
    const over = ended.sessionId
      ? sessionId === ended.sessionId
      : !ended.except || sessionId !== ended.except;
    if (over) await removeBrowser(repository, channel.userId, channel);
  }
}
