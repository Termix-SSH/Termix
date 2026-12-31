/**
 * Core data that moves into a plugin's tables once they exist. Runs whenever
 * a plugin's migrations applied something, at boot or when a plugin is
 * enabled later, so the data is in place before the plugin's activate runs. Each move is
 * idempotent and does nothing until its target table exists.
 */

import { runLdapProviderMigration } from "./ldap-provider-migration.js";
import { runOpksshConfigMigration } from "./opkssh-config-migration.js";
import { runTermixIdentityCaMigration } from "./termix-identity-ca-migration.js";
import { runSessionRecordingDataMigration } from "./session-recording-data-migration.js";
import { runNotificationChannelMigration } from "./notification-channel-migration.js";
import { runHostStatusSettingsMigration } from "./host-status-settings-migration.js";
import { runAuditForwardingMigration } from "./audit-forwarding-migration.js";

export async function runPluginDataMoves(pluginId: string): Promise<void> {
  await runLdapProviderMigration();
  await runOpksshConfigMigration();
  await runTermixIdentityCaMigration();
  // Sets how long history is kept, which the plugin prunes by on activate.
  // It looks for every recording's file, so only that feature's start runs it.
  if (pluginId === "session-recording") {
    await runSessionRecordingDataMigration();
  }
  // Automations name channels by id, so they are in place before it starts.
  await runNotificationChannelMigration();
  // The plugin forwards from its own settings, so they are in place first.
  await runAuditForwardingMigration();
  // Sets the check interval, which the plugin reads when it activates.
  await runHostStatusSettingsMigration();
}
