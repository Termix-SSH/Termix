import { createCurrentCredentialRepository } from "../database/repositories/factory.js";
import { sendCoreAlert } from "../notify/core-notify.js";
import { coreTimers } from "../schedule/timers.js";
import {
  parseStamp,
  REMINDER_REPEAT_DAYS,
  reminderDue,
} from "../../types/credential-health.js";

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
// Alerts are served by a feature, which starts after this.
const FIRST_AFTER_MS = 2 * 60 * 1000;
const REPEAT_MS = REMINDER_REPEAT_DAYS * 24 * 60 * 60 * 1000;

/** One alert to the owner of each due secret, then one a month. */
export async function sendDueSecretReminders(now = new Date()): Promise<void> {
  const repository = createCurrentCredentialRepository();
  for (const credential of await repository.listWithReminders()) {
    // A certificate has its own end date, shown instead of a reminder.
    if (credential.certPublicKey) continue;
    if (!reminderDue(credential, now)) continue;
    const sent = parseStamp(credential.secretReminderSentAt);
    if (sent && now.getTime() - sent.getTime() < REPEAT_MS) continue;

    const changed = parseStamp(credential.secretChangedAt);
    const reached = await sendCoreAlert({
      title: `Time to change the secret for ${credential.name}`,
      body: (time) =>
        `${
          changed
            ? `It was last changed on ${time(changed)}.`
            : "It is not known when it was last changed."
        } Open Credentials to change it or move the reminder.`,
      severity: "warning",
      category: "termix.credential_due",
      audience: { userId: credential.userId },
      link: { tab: "credentials" },
      // A new key each time, so an unread one does not hold back the next.
      dedupeKey: `credential-due-${credential.id}-${now.toISOString().slice(0, 10)}`,
    });
    // Alerts can be off or still starting. Then the next round tries again.
    if (reached > 0) {
      await repository.markReminderSent(credential.id, now.toISOString());
    }
  }
}

export function startSecretReminders(): void {
  coreTimers.every(CHECK_EVERY_MS, () => sendDueSecretReminders(), {
    id: "secret_reminders",
    firstAfterMs: FIRST_AFTER_MS,
  });
}
