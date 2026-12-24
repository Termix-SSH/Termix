import { writeHostDefaultsToExport } from "../hosts/defaults/user-export.js";
import type { Express, RequestHandler } from "express";
import fs from "fs";
import { auditSecretReveal } from "../audit/secret-reveal.js";
import { apiLogger } from "../logging/logger.js";
import { AuthManager } from "../auth/auth-manager.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { UserDataExport } from "./user-data-export.js";
import {
  createExportFile,
  exportDownloadName,
  removeExportFile,
  type ExportFile,
} from "./export-file.js";
import { writeUserPluginTables } from "../plugins/user-data.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentPluginSettingsRepository,
  createCurrentSettingsRepository,
  createCurrentSshCredentialUsageRepository,
  createCurrentUserRepository,
} from "./repositories/factory.js";
import {
  selectExportableSettings,
  type SettingData,
} from "./export-settings.js";
import {
  listProtocolLoginsForHosts,
  toPortableLogins,
} from "../hosts/protocol-auth/protocol-auth.js";
import { parseUserAgent } from "../auth/user-agent-parser.js";
import type { AuthenticatedRequest } from "../../types/index.js";
import Database from "better-sqlite3";

async function getExportableSettings(isAdmin: boolean): Promise<SettingData[]> {
  const settingsRows = await createCurrentSettingsRepository().listAll();
  return selectExportableSettings(settingsRows, isAdmin);
}

function writeSettingsToExportDatabase(
  exportDb: Database.Database,
  settingsRows: SettingData[],
): void {
  const insertSetting = exportDb.prepare(`
    INSERT INTO settings (key, value)
    VALUES (?, ?)
  `);

  for (const setting of settingsRows) {
    insertSetting.run(setting.key, setting.value);
  }
}

export function registerExportRoute(
  app: Express,
  authenticateJWT: RequestHandler,
): void {
  const authManager = AuthManager.getInstance();
  /**
   * @openapi
   * /database/export:
   *   post:
   *     summary: Export user data
   *     description: Exports the signed in user's data as a SQLite database file, with saved passwords and keys in plain text. Takes no body.
   *     tags:
   *       - Database
   *     responses:
   *       200:
   *         description: User data exported successfully.
   *       403:
   *         description: The user's data is locked; sign in again.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to export user data.
   */
  app.post("/database/export", authenticateJWT, async (req, res) => {
    try {
      const userId = (req as AuthenticatedRequest).userId;
      const deviceInfo = parseUserAgent(req);

      const userRepository = createCurrentUserRepository();
      const user = await userRepository.findById(userId);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      const isExternalUser = !!user.isExternal;

      if (!DataCrypto.getUserDataKey(userId)) {
        if (isExternalUser) {
          const externalUnlocked = await authManager.authenticateExternalUser(
            userId,
            deviceInfo.type,
          );
          if (!externalUnlocked) {
            return res.status(403).json({
              error: "Failed to unlock user data with SSO credentials",
            });
          }
        } else {
          return res.status(403).json({
            error: "User data is locked. Please log in again.",
          });
        }
      }

      apiLogger.info("Exporting user data as SQLite", {
        operation: "user_data_sqlite_export_api",
        userId,
      });

      const userDataKey = DataCrypto.getUserDataKey(userId);
      if (!userDataKey) {
        throw new Error("User data not unlocked");
      }

      let exportFile: ExportFile;
      try {
        exportFile = createExportFile();
      } catch (dirError) {
        apiLogger.error("Failed to create temp directory", dirError, {
          operation: "export_temp_dir_error",
        });
        throw new Error(
          `Failed to create temp directory: ${dirError.message}`,
          {
            cause: dirError,
          },
        );
      }

      const filename = exportDownloadName(String(user.username ?? ""));
      const tempPath = exportFile.path;

      apiLogger.info("Creating export database", {
        operation: "export_db_creation",
        userId,
        tempPath,
      });

      let exportDb: Database.Database | null = null;
      try {
        exportDb = new Database(tempPath);
        // A scratch file: without these every row is its own synced commit, and
        // plugin rows may point at hosts the export leaves out.
        exportDb.pragma("journal_mode = OFF");
        exportDb.pragma("synchronous = OFF");
        exportDb.pragma("foreign_keys = OFF");
        exportDb.exec(`
        CREATE TABLE users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          is_admin INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE ssh_data (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          connection_type TEXT NOT NULL DEFAULT 'ssh',
          name TEXT,
          ip TEXT NOT NULL,
          port INTEGER NOT NULL,
          username TEXT NOT NULL,
          folder TEXT,
          tags TEXT,
          pin INTEGER NOT NULL DEFAULT 0,
          auth_type TEXT NOT NULL,
          force_keyboard_interactive TEXT,
          password TEXT,
          key TEXT,
          key_password TEXT,
          key_type TEXT,
          sudo_password TEXT,
          credential_id INTEGER,
          override_credential_username INTEGER,
          jump_hosts TEXT,
          status_check_enabled INTEGER NOT NULL DEFAULT 1,
          status_check_interval INTEGER,
          ssh_options TEXT,
          notes TEXT,
          custom_fields TEXT,
          use_socks5 INTEGER,
          socks5_host TEXT,
          socks5_port INTEGER,
          socks5_username TEXT,
          socks5_password TEXT,
          socks5_proxy_chain TEXT,
          port_knock_sequence TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE plugin_settings (
          plugin_id TEXT NOT NULL,
          host_id INTEGER NOT NULL,
          key TEXT NOT NULL,
          value TEXT
        );

        CREATE TABLE host_protocol_auth (
          host_id INTEGER NOT NULL,
          protocol TEXT NOT NULL,
          auth_type TEXT NOT NULL,
          credential_id INTEGER,
          username TEXT,
          password TEXT,
          fields TEXT
        );

        CREATE TABLE ssh_credentials (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          folder TEXT,
          tags TEXT,
          auth_type TEXT NOT NULL,
          username TEXT,
          password TEXT,
          key TEXT,
          private_key TEXT,
          public_key TEXT,
          key_password TEXT,
          key_type TEXT,
          detected_key_type TEXT,
          cert_public_key TEXT,
          secret_changed_at TEXT,
          secret_reminder TEXT,
          usage_count INTEGER NOT NULL DEFAULT 0,
          last_used TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE ssh_credential_usage (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          credential_id INTEGER NOT NULL,
          host_id INTEGER NOT NULL,
          user_id TEXT NOT NULL,
          used_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);

        const userRecord = user;
        const insertUser = exportDb.prepare(`
        INSERT INTO users (id, username, password_hash, is_admin)
        VALUES (?, ?, ?, ?)
      `);
        insertUser.run(
          userRecord.id,
          userRecord.username,
          "[EXPORTED_USER_NO_PASSWORD]",
          userRecord.isAdmin ? 1 : 0,
        );

        const sshHosts =
          await createCurrentHostRepository().listDecryptedByUserId(userId);
        const insertHost = exportDb.prepare(`
        INSERT INTO ssh_data (id, user_id, connection_type, name, ip, port, username, folder, tags, pin, auth_type, force_keyboard_interactive, password, key, key_password, key_type, sudo_password, credential_id, override_credential_username, jump_hosts, status_check_enabled, status_check_interval, ssh_options, notes, custom_fields, use_socks5, socks5_host, socks5_port, socks5_username, socks5_password, socks5_proxy_chain, port_knock_sequence, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

        for (const decrypted of sshHosts) {
          insertHost.run(
            decrypted.id,
            decrypted.userId,
            decrypted.connectionType || "ssh",
            decrypted.name || null,
            decrypted.ip,
            decrypted.port,
            decrypted.username,
            decrypted.folder || null,
            decrypted.tags || null,
            decrypted.pin ? 1 : 0,
            decrypted.authType,
            decrypted.forceKeyboardInteractive || null,
            decrypted.password || null,
            decrypted.key || null,
            decrypted.keyPassword || null,
            decrypted.keyType || null,
            decrypted.sudoPassword || null,
            decrypted.credentialId || null,
            decrypted.overrideCredentialUsername ? 1 : 0,
            decrypted.jumpHosts || null,
            decrypted.statusCheckEnabled === false ? 0 : 1,
            decrypted.statusCheckInterval ?? null,
            decrypted.sshOptions || null,
            decrypted.notes || null,
            decrypted.customFields || null,
            decrypted.useSocks5 ? 1 : 0,
            decrypted.socks5Host || null,
            decrypted.socks5Port || null,
            decrypted.socks5Username || null,
            decrypted.socks5Password || null,
            decrypted.socks5ProxyChain || null,
            decrypted.portKnockSequence || null,
            decrypted.createdAt,
            decrypted.updatedAt,
          );
        }

        // Host-scope plugin settings travel with their hosts. Secrets are sealed
        // with this server's key, which the importing server does not have.
        const insertPluginSetting = exportDb.prepare(
          "INSERT INTO plugin_settings (plugin_id, host_id, key, value) VALUES (?, ?, ?, ?)",
        );
        const hostPluginRows =
          await createCurrentPluginSettingsRepository().getAllForScopeIds(
            "host",
            sshHosts.map((host) => String(host.id)),
          );
        for (const row of hostPluginRows) {
          if (row.encrypted) continue;
          insertPluginSetting.run(
            row.pluginId,
            Number(row.scopeId),
            row.key,
            row.value,
          );
        }

        // Plugin protocol logins, decrypted like the host's own secrets.
        const insertProtocolAuth = exportDb.prepare(
          "INSERT INTO host_protocol_auth (host_id, protocol, auth_type, credential_id, username, password, fields) VALUES (?, ?, ?, ?, ?, ?, ?)",
        );
        const protocolLogins = await listProtocolLoginsForHosts(
          sshHosts.map((host) => host.id as number),
          userId,
        );
        for (const [hostId, logins] of protocolLogins) {
          for (const [protocol, login] of Object.entries(
            toPortableLogins(logins),
          )) {
            insertProtocolAuth.run(
              hostId,
              protocol,
              login.authType,
              login.credentialId,
              login.username,
              login.password,
              JSON.stringify(login.fields),
            );
          }
        }

        const credentials =
          await createCurrentCredentialRepository().listDecryptedByUserId(
            userId,
          );
        const insertCred = exportDb.prepare(`
        INSERT INTO ssh_credentials (id, user_id, name, description, folder, tags, auth_type, username, password, key, private_key, public_key, key_password, key_type, detected_key_type, usage_count, last_used, created_at, updated_at, cert_public_key, secret_changed_at, secret_reminder)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

        for (const decrypted of credentials) {
          insertCred.run(
            decrypted.id,
            decrypted.userId,
            decrypted.name,
            decrypted.description || null,
            decrypted.folder || null,
            decrypted.tags || null,
            decrypted.authType,
            decrypted.username,
            decrypted.password || null,
            decrypted.key || null,
            decrypted.privateKey || null,
            decrypted.publicKey || null,
            decrypted.keyPassword || null,
            decrypted.keyType || null,
            decrypted.detectedKeyType || null,
            decrypted.usageCount || 0,
            decrypted.lastUsed || null,
            decrypted.createdAt,
            decrypted.updatedAt,
            decrypted.certPublicKey || null,
            decrypted.secretChangedAt || null,
            decrypted.secretReminder || null,
          );
        }

        // Rows the user owns in plugin tables travel with the export.
        await writeUserPluginTables(exportDb, userId);

        const sshCredentialUsageRepository =
          createCurrentSshCredentialUsageRepository();
        const usage = await sshCredentialUsageRepository.listByUserId(userId);
        const insertUsage = exportDb.prepare(`
        INSERT INTO ssh_credential_usage (id, credential_id, host_id, user_id, used_at)
        VALUES (?, ?, ?, ?, ?)
      `);
        for (const item of usage) {
          insertUsage.run(
            item.id,
            item.credentialId,
            item.hostId,
            item.userId,
            item.usedAt,
          );
        }

        writeSettingsToExportDatabase(
          exportDb,
          await getExportableSettings(!!user.isAdmin),
        );
        await writeHostDefaultsToExport(exportDb, userId);
      } catch (writeError) {
        exportDb?.close();
        removeExportFile(exportFile);
        throw writeError;
      }
      exportDb.close();

      await auditSecretReveal(req, {
        resourceType: "user",
        resourceId: userId,
        resourceName: user.username,
        fields: ["export"],
      });
      res.setHeader("Content-Type", "application/x-sqlite3");
      res.attachment(filename);

      const fileStream = fs.createReadStream(tempPath);

      fileStream.on("error", (streamError) => {
        apiLogger.error("File stream error during export", streamError, {
          operation: "export_file_stream_error",
          userId,
          tempPath,
        });
        if (!res.headersSent) {
          res.status(500).json({
            error: "Failed to stream export file",
          });
        }
      });

      fileStream.on("end", () => {
        apiLogger.success("User data exported as SQLite successfully", {
          operation: "user_data_sqlite_export_success",
          userId,
          filename,
        });
      });

      // "close" also fires when the client aborts mid download, which "end"
      // does not, so the decrypted export never stays behind on disk.
      fileStream.on("close", () => removeExportFile(exportFile));
      res.on("close", () => fileStream.destroy());

      fileStream.pipe(res);
    } catch (error) {
      apiLogger.error("User data SQLite export failed", error, {
        operation: "user_data_sqlite_export_failed",
      });
      res.status(500).json({
        error: "Failed to export user data",
      });
    }
  });
}

export function registerExportPreviewRoute(
  app: Express,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /database/export/preview:
   *   post:
   *     summary: Preview user data export
   *     description: Generates a preview of the user data export, including statistics about the data.
   *     tags:
   *       - Database
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               scope:
   *                 type: string
   *               includeCredentials:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Export preview generated successfully.
   *       500:
   *         description: Failed to generate export preview.
   */
  app.post("/database/export/preview", authenticateJWT, async (req, res) => {
    try {
      const userId = (req as AuthenticatedRequest).userId;
      const { scope = "user_data", includeCredentials = true } = req.body;

      const exportData = await UserDataExport.exportUserData(userId, {
        format: "encrypted",
        scope,
        includeCredentials,
      });

      const stats = UserDataExport.getExportStats(exportData);

      res.json({
        preview: true,
        stats,
        estimatedSize: JSON.stringify(exportData).length,
      });

      apiLogger.success("Export preview generated", {
        operation: "export_preview_api_success",
        userId,
        totalRecords: stats.totalRecords,
      });
    } catch (error) {
      apiLogger.error("Export preview failed", error, {
        operation: "export_preview_api_failed",
      });
      res.status(500).json({
        error: "Failed to generate export preview",
      });
    }
  });
}
