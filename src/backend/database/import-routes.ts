import { sshOptionsForWrite } from "../hosts/ssh-options.js";
import {
  applyDefaultsAfterHostWrites,
  applyHostDefaultsToWrite,
} from "../hosts/defaults/index.js";
import { recompute } from "../hosts/defaults/recompute.js";
import { importHostDefaults } from "../hosts/defaults/user-export.js";
import type { Express, RequestHandler } from "express";
import multer from "multer";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { apiLogger } from "../logging/logger.js";
import { AuthManager } from "../auth/auth-manager.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { importUserPluginRows } from "../plugins/user-data.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentSettingsRepository,
  createCurrentUserRepository,
} from "./repositories/factory.js";
import { applyPluginHostImportSettings } from "../hosts/host-plugin-settings.js";
import { isImportableSetting, type SettingData } from "./export-settings.js";
import {
  keepUsableProtocolCredentials,
  readProtocolAuthPayload,
  writeProtocolAuth,
} from "../hosts/protocol-auth/protocol-auth.js";
import { parseUserAgent } from "../auth/user-agent-parser.js";
import { storedCustomFields } from "../../types/custom-fields.js";
import type { AuthenticatedRequest } from "../../types/index.js";
import { DatabaseSaveTrigger } from "./db/index.js";
import Database from "better-sqlite3";

/** Where an import file waits while it is read. */
export function uploadsDir(): string {
  return path.join(process.env.DATA_DIR || "./db/data", "uploads");
}

function readImportedSettings(importDb: Database.Database): SettingData[] {
  return (
    importDb.prepare("SELECT key, value FROM settings").all() as SettingData[]
  ).filter((row) => isImportableSetting(row.key));
}

async function upsertImportedSetting(setting: SettingData): Promise<void> {
  await createCurrentSettingsRepository().upsert(setting.key, setting.value);
}

/**
 * Status check columns from an export row. Exports from before 2.9.0 only
 * have stats_config, which carried them.
 */
function legacyStatusCheck(row: Record<string, unknown>): {
  statusCheckEnabled: boolean;
  statusCheckInterval: number | null;
} {
  if (row.status_check_enabled !== undefined) {
    return {
      statusCheckEnabled: Boolean(row.status_check_enabled),
      statusCheckInterval:
        typeof row.status_check_interval === "number"
          ? row.status_check_interval
          : null,
    };
  }
  let legacy: Record<string, unknown> = {};
  try {
    legacy =
      typeof row.stats_config === "string" && row.stats_config
        ? JSON.parse(row.stats_config)
        : {};
  } catch {
    legacy = {};
  }
  const seconds = Number(legacy.statusCheckInterval);
  return {
    statusCheckEnabled:
      legacy.statusCheckEnabled !== false && legacy.disableTcpPing !== true,
    statusCheckInterval:
      legacy.useGlobalStatusInterval === false &&
      Number.isInteger(seconds) &&
      seconds >= 5
        ? seconds
        : null,
  };
}

/**
 * A host's plugin protocol logins from an export. The file's credential ids
 * belong to the server that wrote it, so a login keeps one only when it maps
 * to a credential imported alongside it.
 */
async function importHostProtocolLogins(
  importDb: Database.Database,
  host: Record<string, unknown>,
  hostId: number,
  userId: string,
  credentialIds: Map<number, number>,
): Promise<void> {
  let rows: Array<Record<string, unknown>>;
  try {
    rows = importDb
      .prepare("SELECT * FROM host_protocol_auth WHERE host_id = ?")
      .all(host.id) as Array<Record<string, unknown>>;
  } catch {
    // An export from before 2.9.0 has no protocol logins.
    return;
  }
  const protocolAuth: Record<string, unknown> = {};
  for (const row of rows) {
    let fields: unknown = {};
    try {
      fields = JSON.parse(String(row.fields ?? "{}"));
    } catch {
      fields = {};
    }
    protocolAuth[String(row.protocol)] = {
      authType: row.auth_type,
      credentialId: credentialIds.get(row.credential_id as number) ?? null,
      username: row.username,
      password: row.password,
      fields,
    };
  }
  const patch = readProtocolAuthPayload({ protocolAuth });
  if (!patch) return;
  await writeProtocolAuth(
    userId,
    hostId,
    await keepUsableProtocolCredentials(patch, userId),
    { isOwner: true },
  );
}

/**
 * What an exported host carries for plugins: the plugin_settings rows a 2.9
 * export writes, plus the whole row in camelCase so a plugin's import
 * normalizer can read the columns a 2.8 export still had.
 */
function importedHostPluginSettings(
  importDb: Database.Database,
  host: Record<string, unknown>,
): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(host)) {
    raw[column.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }

  const pluginSettings: Record<string, Record<string, unknown>> = {};
  try {
    const rows = importDb
      .prepare(
        "SELECT plugin_id, key, value FROM plugin_settings WHERE host_id = ?",
      )
      .all(host.id) as Array<{
      plugin_id: string;
      key: string;
      value: string | null;
    }>;
    for (const row of rows) {
      let value: unknown = null;
      try {
        value = row.value === null ? null : JSON.parse(row.value);
      } catch {
        continue;
      }
      (pluginSettings[row.plugin_id] ??= {})[row.key] = value;
    }
  } catch {
    // A 2.8 export has no plugin_settings table.
  }
  raw.pluginSettings = pluginSettings;
  return raw;
}

export function registerImportRoute(
  app: Express,
  authenticateJWT: RequestHandler,
): void {
  const authManager = AuthManager.getInstance();

  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, uploadsDir());
    },
    filename: (req, file, cb) => {
      cb(null, `${Date.now()}-${randomUUID()}.sqlite`);
    },
  });

  const upload = multer({
    storage: storage,
    limits: {
      fileSize: 1024 * 1024 * 1024,
      files: 1,
    },
    fileFilter: (req, file, cb) => {
      if (
        file.originalname.endsWith(".termix-export.sqlite") ||
        file.originalname.endsWith(".sqlite")
      ) {
        cb(null, true);
      } else {
        cb(
          Object.assign(
            new Error("Only .termix-export.sqlite files are allowed"),
            { status: 400 },
          ),
        );
      }
    },
  });

  /**
   * @openapi
   * /database/import:
   *   post:
   *     summary: Import user data
   *     description: Imports user data from a SQLite database file.
   *     tags:
   *       - Database
   *     requestBody:
   *       required: true
   *       content:
   *         multipart/form-data:
   *           schema:
   *             type: object
   *             properties:
   *               file:
   *                 type: string
   *                 format: binary
   *               password:
   *                 type: string
   *     responses:
   *       200:
   *         description: Incremental import completed successfully.
   *       400:
   *         description: No file uploaded or password required for import.
   *       401:
   *         description: Invalid password.
   *       500:
   *         description: Failed to import SQLite data.
   */
  app.post(
    "/database/import",
    authenticateJWT,
    upload.single("file"),
    DatabaseSaveTrigger.batched(async (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ error: "No file uploaded" });
        }

        const userId = (req as AuthenticatedRequest).userId;
        const deviceInfo = parseUserAgent(req);

        const userRepository = createCurrentUserRepository();
        const userRecord = await userRepository.findById(userId);

        if (!userRecord) {
          return res.status(404).json({ error: "User not found" });
        }

        const isExternalUser = !!userRecord.isExternal;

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

        apiLogger.info("Importing SQLite data", {
          operation: "sqlite_import_api",
          userId,
          filename: req.file.originalname,
          fileSize: req.file.size,
          mimetype: req.file.mimetype,
        });

        const userDataKey = DataCrypto.getUserDataKey(userId);
        if (!userDataKey) {
          throw new Error("User data not unlocked");
        }

        if (!fs.existsSync(req.file.path)) {
          return res.status(400).json({
            error: "Uploaded file not found",
            details: "File was not properly uploaded",
          });
        }

        const fileHeader = Buffer.alloc(16);
        const fd = fs.openSync(req.file.path, "r");
        fs.readSync(fd, fileHeader, 0, 16, 0);
        fs.closeSync(fd);

        const sqliteHeader = "SQLite format 3";
        if (fileHeader.toString("utf8", 0, 15) !== sqliteHeader) {
          return res.status(400).json({
            error: "Invalid file format - not a SQLite database",
            details: `Expected SQLite file, got file starting with: ${fileHeader.toString("utf8", 0, 15)}`,
          });
        }

        let importDb;
        try {
          importDb = new Database(req.file.path, { readonly: true });

          importDb
            .prepare("SELECT name FROM sqlite_master WHERE type='table'")
            .all();
        } catch (sqliteError) {
          return res.status(400).json({
            error: "Failed to open SQLite database",
            details: sqliteError.message,
          });
        }

        const result = {
          success: false,
          summary: {
            sshHostsImported: 0,
            sshCredentialsImported: 0,
            pluginItemsImported: 0,
            credentialUsageImported: 0,
            settingsImported: 0,
            skippedItems: 0,
            errors: [],
          },
        };

        try {
          // The file's credential ids belong to the server that wrote it.
          const credentialIds = new Map<number, number>();
          try {
            const importedCreds = importDb
              .prepare("SELECT * FROM ssh_credentials")
              .all();
            for (const cred of importedCreds) {
              try {
                const credentialRepository =
                  createCurrentCredentialRepository();
                const existingId =
                  await credentialRepository.findIdForImportIdentity(
                    userId,
                    cred.name,
                    cred.username,
                  );

                if (existingId !== null) {
                  credentialIds.set(cred.id, existingId);
                  result.summary.skippedItems++;
                  continue;
                }

                const credData = {
                  userId: userId,
                  name: cred.name,
                  description: cred.description,
                  folder: cred.folder,
                  tags: cred.tags,
                  authType: cred.auth_type,
                  username: cred.username,
                  password: cred.password,
                  key: cred.key,
                  privateKey: cred.private_key,
                  publicKey: cred.public_key,
                  keyPassword: cred.key_password,
                  keyType: cred.key_type,
                  detectedKeyType: cred.detected_key_type,
                  certPublicKey: cred.cert_public_key ?? null,
                  secretChangedAt: cred.secret_changed_at ?? null,
                  secretReminder: cred.secret_reminder ?? null,
                  usageCount: cred.usage_count || 0,
                  lastUsed: cred.last_used,
                  createdAt: cred.created_at || new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                };

                const created =
                  await credentialRepository.createEncryptedForUser(
                    userId,
                    credData,
                  );
                credentialIds.set(cred.id, Number(created.id));
                result.summary.sshCredentialsImported++;
              } catch (credError) {
                result.summary.errors.push(
                  `SSH credential import error: ${credError.message}`,
                );
              }
            }
          } catch {
            apiLogger.info(
              "ssh_credentials table not found in import file, skipping",
            );
          }

          try {
            const importedHosts = importDb
              .prepare("SELECT * FROM ssh_data")
              .all();
            const importedHostIds: number[] = [];
            for (const host of importedHosts) {
              try {
                const hostRepository = createCurrentHostRepository();
                const exists = await hostRepository.existsForImportIdentity(
                  userId,
                  host.ip,
                  host.port,
                  host.username,
                );

                if (exists) {
                  result.summary.skippedItems++;
                  continue;
                }

                const hostData = {
                  userId: userId,
                  connectionType: host.connection_type || "ssh",
                  name: host.name,
                  ip: host.ip,
                  port: host.port,
                  username: host.username,
                  folder: host.folder,
                  tags: host.tags,
                  pin: Boolean(host.pin),
                  authType: host.auth_type,
                  forceKeyboardInteractive: host.force_keyboard_interactive,
                  password: host.password,
                  key: host.key,
                  keyPassword: host.key_password,
                  keyType: host.key_type,
                  sudoPassword: host.sudo_password,
                  credentialId: credentialIds.get(host.credential_id) ?? null,
                  overrideCredentialUsername: Boolean(
                    host.override_credential_username,
                  ),
                  jumpHosts: host.jump_hosts,
                  ...legacyStatusCheck(host),
                  // Exports from before 2.9.0 carry these in terminal_config.
                  sshOptions:
                    host.ssh_options ??
                    sshOptionsForWrite({
                      terminalConfig: host.terminal_config,
                    }) ??
                    null,
                  notes: host.notes,
                  customFields: storedCustomFields(host.custom_fields),
                  useSocks5: Boolean(host.use_socks5),
                  socks5Host: host.socks5_host,
                  socks5Port: host.socks5_port,
                  socks5Username: host.socks5_username,
                  socks5Password: host.socks5_password,
                  socks5ProxyChain: host.socks5_proxy_chain,
                  portKnockSequence: host.port_knock_sequence,
                  createdAt: host.created_at || new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                };

                (hostData as Record<string, unknown>).defaultOverrides =
                  JSON.stringify(
                    await applyHostDefaultsToWrite({
                      ownerId: userId,
                      hostId: null,
                      columns: hostData as Record<string, unknown>,
                      body: hostData as Record<string, unknown>,
                    }),
                  );
                const created = await hostRepository.createEncryptedForUser(
                  userId,
                  hostData,
                );
                await applyPluginHostImportSettings(
                  Number(created.id),
                  importedHostPluginSettings(importDb, host),
                  userId,
                );
                importedHostIds.push(Number(created.id));
                await importHostProtocolLogins(
                  importDb,
                  host,
                  Number(created.id),
                  userId,
                  credentialIds,
                );
                result.summary.sshHostsImported++;
              } catch (hostError) {
                result.summary.errors.push(
                  `SSH host import error: ${hostError.message}`,
                );
              }
            }
            await applyDefaultsAfterHostWrites(importedHostIds);
            for (const hostId of importedHostIds) {
              pluginEvents.emit(TOPICS.hostCreated, { hostId, userId });
            }
          } catch {
            apiLogger.info("ssh_data table not found in import file, skipping");
          }

          const pluginRows = await importUserPluginRows(importDb, userId);
          result.summary.pluginItemsImported += pluginRows.imported;
          result.summary.skippedItems += pluginRows.skipped;
          result.summary.errors.push(...pluginRows.errors);

          const hostDefaults = await importHostDefaults(importDb, userId);
          result.summary.skippedItems += hostDefaults.skipped;
          if (hostDefaults.imported > 0) {
            await recompute({ userIds: [userId] });
          }

          const targetUser = await userRepository.findById(userId);
          if (targetUser?.isAdmin) {
            try {
              const importedSettings = readImportedSettings(importDb);
              for (const setting of importedSettings) {
                try {
                  await upsertImportedSetting(setting);
                  result.summary.settingsImported++;
                } catch (settingError) {
                  result.summary.errors.push(
                    `Setting import error (${setting.key}): ${settingError.message}`,
                  );
                }
              }
            } catch {
              apiLogger.info(
                "settings table not found in import file, skipping",
              );
            }
          } else {
            apiLogger.info(
              "Settings import skipped - only admin users can import settings",
            );
          }

          result.success = true;

          try {
            await DatabaseSaveTrigger.forceSave("database_import");
          } catch (saveError) {
            apiLogger.error(
              "Failed to persist imported data to disk",
              saveError,
              {
                operation: "import_force_save_failed",
                userId,
              },
            );
          }
        } finally {
          if (importDb) {
            importDb.close();
          }
        }

        res.json({
          success: result.success,
          message: result.success
            ? "Incremental import completed successfully"
            : "Import failed",
          summary: result.summary,
        });

        if (result.success) {
          apiLogger.success("SQLite data imported successfully", {
            operation: "sqlite_import_api_success",
            userId,
            summary: result.summary,
          });
        }
      } catch (error) {
        apiLogger.error("SQLite import failed", error, {
          operation: "sqlite_import_api_failed",
          userId: (req as AuthenticatedRequest).userId,
        });
        res.status(500).json({
          error: "Failed to import SQLite data",
        });
      } finally {
        if (req.file) {
          try {
            fs.rmSync(req.file.path, { force: true });
          } catch {
            apiLogger.warn("Failed to clean up uploaded file", {
              operation: "file_cleanup_warning",
              filePath: req.file.path,
            });
          }
        }
      }
    }),
  );
}
