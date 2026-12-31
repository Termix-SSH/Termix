/**
 * Alerts core itself sends (an update is out, a desktop lost its link),
 * through whichever plugin serves as the alert hub. With no hub running they
 * reach nobody, same as a plugin's.
 */

import type { PluginNotification } from "../plugins/sdk/backend.js";
import { activeNotifyHub } from "../plugins/notify-hub.js";
import { resolveAudience } from "../plugins/ctx-notify.js";
import { systemLogger } from "../logging/logger.js";
import { personTime, type PersonTime } from "./person-time.js";
import { getErrorMessage } from "../utils/error-message.js";

/** Shown as the sender of core's alerts. */
export const CORE_ALERT_SOURCE = "termix";

/** A body with a date in it is written once per person. */
type CoreAlert = Omit<PluginNotification, "body"> & {
  audience: NonNullable<PluginNotification["audience"]>;
  body?: string | ((time: PersonTime) => string);
};

function warnFailed(alert: CoreAlert, error: unknown): void {
  systemLogger.warn("Could not send an alert", {
    operation: "core_alert",
    category: alert.category,
    error: getErrorMessage(error),
  });
}

/** Returns how many people it reached. */
export async function sendCoreAlert(alert: CoreAlert): Promise<number> {
  try {
    const hub = await activeNotifyHub();
    if (!hub) return 0;
    const { body, ...rest } = alert;
    const recipients = await resolveAudience(rest.audience);
    if (recipients.length === 0) return 0;
    if (typeof body !== "function") {
      await hub.deliver({
        source: CORE_ALERT_SOURCE,
        recipients,
        notification: { ...rest, body },
      });
      return recipients.length;
    }
    let reached = 0;
    for (const userId of recipients) {
      try {
        await hub.deliver({
          source: CORE_ALERT_SOURCE,
          recipients: [userId],
          notification: { ...rest, body: body(await personTime(userId)) },
        });
        reached++;
      } catch (error) {
        warnFailed(alert, error);
      }
    }
    return reached;
  } catch (error) {
    warnFailed(alert, error);
    return 0;
  }
}
