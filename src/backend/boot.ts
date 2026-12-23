/**
 * The core half of boot that runs once the database is open: user keys, the
 * auth singletons and the one-off data migrations core owns. The starter and
 * the boot integration tests share it so they cannot drift apart.
 */

import { AuthManager } from "./auth/auth-manager.js";
import { DataCrypto } from "./crypto/data-crypto.js";
import { systemLogger } from "./logging/logger.js";

export async function runCoreBootMigrations(): Promise<void> {
  const { UserKeyManager } = await import("./crypto/user-keys.js");
  await UserKeyManager.getInstance().initialize();

  const { runBootDekMigration } =
    await import("./crypto/migration/dek-migration.js");
  await runBootDekMigration({ cleanupLegacy: true });

  await AuthManager.getInstance().initialize();
  DataCrypto.initialize();
  await AuthManager.getInstance().cleanupExpiredSessions();

  // Before anything reads a sealed value: decrypt refuses one sealed for
  // another record, and older rows still carry a temporary id.
  const { runFieldResealMigration } =
    await import("./upgrade/field-reseal-migration.js");
  await runFieldResealMigration();

  // Before anything snapshots shared secrets, which would drop a protocol
  // snapshot whose login has not been copied yet.
  const { runProtocolAuthMigration } =
    await import("./upgrade/protocol-auth-migration.js");
  await runProtocolAuthMigration();

  // Before plugins start and before the host defaults pass reads the ports.
  const { runSshPortRepairMigration } =
    await import("./upgrade/ssh-port-repair-migration.js");
  await runSshPortRepairMigration();

  // After a key rotation: move everything to the new keys.
  const { runKeyRotation } = await import("./crypto/key-rotation.js");
  try {
    await runKeyRotation();
  } catch (error) {
    systemLogger.error("Moving data to the new keys failed", error, {
      operation: "key_rotation_failed",
    });
  }

  // Plugin sealed values move to each plugin's own key.
  const { runPluginSealMigration } =
    await import("./upgrade/plugin-seal-migration.js");
  try {
    await runPluginSealMigration();
  } catch (error) {
    systemLogger.error("Moving plugin sealed values failed", error, {
      operation: "plugin_seal_migration_failed",
    });
  }
}
