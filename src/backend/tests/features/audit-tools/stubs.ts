/**
 * The real SQLite schema and the core modules swapped onto it. Kept apart from
 * helpers.ts, which loads the feature and so needs these mocks first.
 */

import type express from "express";
import { AuditLogRepository } from "../../../database/repositories/audit-log-repository.js";
import type { DatabaseContext } from "../../../database/repositories/database-context.js";
import { PluginSettingsRepository } from "../../../database/repositories/plugin-settings-repository.js";
import { PluginStorageRepository } from "../../../database/repositories/plugin-storage-repository.js";
import { SettingsRepository } from "../../../database/repositories/settings-repository.js";
import { TestSqliteDatabase } from "../../database/repositories/test-support.js";

let adapter: TestSqliteDatabase | null = null;
let database: DatabaseContext;

export async function openDatabase(): Promise<void> {
  adapter = new TestSqliteDatabase("sqlite");
  database = await adapter.connect();
  await adapter.exec(`
    INSERT INTO users (id, username, password_hash, is_admin)
    VALUES ('admin', 'root', 'hash', 1), ('auditor', 'ann', 'hash', 0), ('nobody', 'ned', 'hash', 0);
    INSERT INTO plugins (id, name, version, manifest_json) VALUES ('audit-tools', 'Audit Tools', '1.2.1', '{}');
  `);
}

export async function closeDatabase(): Promise<void> {
  await adapter?.close();
  adapter = null;
}

export const exec = (sql: string) => adapter!.exec(sql);

export const auditLog = () => new AuditLogRepository(database);
export const storage = () => new PluginStorageRepository(database);
export const pluginSettings = () => new PluginSettingsRepository(database);
export const coreSettings = () => new SettingsRepository(database);

/** For vi.mock of the repository factory. */
export const factory = {
  createCurrentAuditLogRepository: auditLog,
  createCurrentLazyPluginStorageRepository: storage,
  createCurrentPluginStorageRepository: storage,
  createCurrentPluginSettingsRepository: pluginSettings,
  createCurrentSettingsRepository: coreSettings,
  createCurrentPluginRepository: () => ({
    findById: async (id: string) => ({ id }),
  }),
  createCurrentUserRepository: () => ({
    findById: async (id: string) => ({ id, username: `name-of-${id}` }),
  }),
};

/** For vi.mock of the permission manager. */
export const permissionManager = {
  PermissionManager: {
    getInstance: () => ({
      requireAdmin:
        () =>
        (
          req: express.Request & { userId?: string },
          res: express.Response,
          next: express.NextFunction,
        ) =>
          req.userId === "admin"
            ? next()
            : res.status(403).json({ error: "Admin access required" }),
      hasPermission: async (userId: string, permission: string) =>
        permission === "audit-tools.export" &&
        (userId === "admin" || userId === "auditor"),
    }),
  },
};

/** Puts a line straight into the log, as if written at this time. */
export const oldEntry = (action: string, timestamp: string) =>
  auditLog().create({
    userId: null,
    username: "system",
    action,
    resourceType: "test",
    success: true,
    timestamp,
  });
