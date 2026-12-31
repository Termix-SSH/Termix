/**
 * What the recorder reads from core, in memory: settings, plugin storage and
 * the data folder. Use it with:
 *
 * vi.mock("<database>/repositories/factory.js", () =>
 *   import("./fake-core.js").then((m) => m.repositoryFactory));
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";

const PLUGIN = "session-recording";

interface AuditEntry {
  userId: string | null;
  username: string;
  action: string;
  resourceId?: string;
  resourceName?: string;
  details?: string;
}

const settingKey = (
  plugin: string,
  scope: string,
  scopeId: string | null,
  key: string,
) => [plugin, scope, scopeId ?? "", key].join("|");

export const core = {
  settings: new Map<string, string>(),
  storage: new Map<string, string>(),
  settingsFail: false,
  audits: [] as AuditEntry[],
  /** DATA_DIR of the test. */
  dir: "",
  setUp() {
    this.settings.clear();
    this.storage.clear();
    this.settingsFail = false;
    this.audits = [];
    this.dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "termix-recording-")),
    );
    vi.stubEnv("DATA_DIR", path.join(this.dir, "data"));
  },
  tearDown() {
    vi.unstubAllEnvs();
    fs.rmSync(this.dir, { recursive: true, force: true });
  },
  admin(key: string, value: unknown) {
    this.settings.set(
      settingKey(PLUGIN, "admin", null, key),
      JSON.stringify(value),
    );
  },
  host(hostId: number, key: string, value: unknown, plugin = PLUGIN) {
    this.settings.set(
      settingKey(plugin, "host", String(hostId), key),
      JSON.stringify(value),
    );
  },
  hasHost(hostId: number, key: string) {
    return this.settings.has(settingKey(PLUGIN, "host", String(hostId), key));
  },
  /** Where recordings go without a chosen folder. */
  get folder() {
    return path.join(this.dir, "data", "plugin-data", PLUGIN);
  },
};

export const repositoryFactory = {
  createCurrentPluginSettingsRepository: () => ({
    async get(
      plugin: string,
      scope: string,
      scopeId: string | null,
      key: string,
    ) {
      if (core.settingsFail) throw new Error("no database");
      const value = core.settings.get(settingKey(plugin, scope, scopeId, key));
      return value === undefined ? null : { value, encrypted: false };
    },
    async listByKey(plugin: string, scope: string, key: string) {
      return [...core.settings.keys()]
        .map((entry) => entry.split("|"))
        .filter((p) => p[0] === plugin && p[1] === scope && p[3] === key)
        .map((p) => ({ scopeId: p[2] }));
    },
    async delete(
      plugin: string,
      scope: string,
      scopeId: string | null,
      key: string,
    ) {
      core.settings.delete(settingKey(plugin, scope, scopeId, key));
    },
  }),
  createCurrentPluginStorageRepository: () => ({
    get: async (_plugin: string, key: string) => core.storage.get(key) ?? null,
    set: async (_plugin: string, key: string, value: string) =>
      void core.storage.set(key, value),
  }),
};

export const auditLogger = {
  getAuditUsername: async (userId: string) => userId,
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
  logAudit: async (entry: AuditEntry) => void core.audits.push(entry),
};
