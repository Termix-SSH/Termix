/**
 * Runs a built-in feature against a real in-memory SQLite database with a
 * small fake context, its router mounted the way core mounts it: JSON
 * parsed, the acting user taken from the request.
 *
 * Core modules the features reach for directly (system key, repositories,
 * lockout, audit) are swapped by the test file with featureCoreMocks:
 *
 *   vi.mock("../../../utils/system-crypto.js", () =>
 *     import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto));
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as connection from "../../database/db/connection.js";
import type { PortableDatabase } from "../../database/repositories/database-context.js";
import express, { type Router } from "express";
import type { PluginNotification } from "../../plugins/sdk/backend.js";
import { buildTable } from "../../plugins/sdk/table-builder.js";
import { runAsActor } from "../../plugins/actor.js";
import { resetAuthRegistryForTests } from "../../auth/registry.js";
import { LoginMethodError } from "../../auth/types.js";
import type { PluginManifest } from "../../plugins/manifest.js";
import {
  applyMigrationList,
  migrationsFromSource,
  type MigrationRunner,
} from "../../plugins/migrations.js";
import type {
  BuiltInFeatureModule,
  FeatureContext,
} from "../../features/types.js";
import type { FeatureMigrations } from "../../features/migrations.js";

/** What the swapped core modules remember, reset by each startFeature. */
export const featureCoreMocks = {
  enrollments: new Set<string>(),
  refuseEnrollment: null as string | null,
  /** This session proved its second factor, or there is none to prove. */
  factorProved: true,
  loginAttemptLimit: 5,
  coreSettings: { app_name: "Termix Test" } as Record<string, string>,
  disabledUsers: new Set<string>(),
  audits: [] as Array<{ action: string; details?: string }>,
  failures: new Map<string, number>(),
  /** Capabilities granted per feature; core grants a built-in all it declares. */
  grants: new Map<string, string[]>(),
  reset(): void {
    this.enrollments.clear();
    this.refuseEnrollment = null;
    this.factorProved = true;
    this.loginAttemptLimit = 5;
    this.coreSettings = { app_name: "Termix Test" };
    this.disabledUsers.clear();
    this.audits = [];
    this.failures.clear();
    this.grants.clear();
  },
};

const enrollmentKey = (userId: string, factorId: string) =>
  `${userId}:${factorId}`;

export const mockSystemCrypto = {
  SystemCrypto: {
    getInstance: () => ({
      getEncryptionKey: async () => Buffer.alloc(32, 7),
      getPreviousKeys: async () => [],
    }),
  },
};

export const mockRepositoryFactory = {
  createCurrentUserAuthRepository: () => ({
    recordSecondFactor: async (userId: string, _owner: string, id: string) => {
      featureCoreMocks.enrollments.add(enrollmentKey(userId, id));
    },
    removeSecondFactor: async (userId: string, _owner: string, id: string) => {
      featureCoreMocks.enrollments.delete(enrollmentKey(userId, id));
    },
  }),
  createCurrentSessionRepository: () => ({
    revokeAllForUser: async () => undefined,
    clearRestrictionForUser: async () => undefined,
  }),
  createCurrentLoginHistoryRepository: () => ({
    add: async () => undefined,
    deleteByUserId: async () => undefined,
  }),
  createCurrentTrustedDeviceRepository: () => ({
    deleteByUserId: async () => undefined,
  }),
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => featureCoreMocks.coreSettings[key] ?? null,
  }),
  createCurrentPluginPermissionGrantRepository: () => ({
    listByPlugin: async (pluginId: string) =>
      (featureCoreMocks.grants.get(pluginId) ?? []).map((capability) => ({
        capability,
      })),
  }),
  createCurrentUserRepository: () => ({
    findById: async (id: string) => ({
      id,
      disabledAt: featureCoreMocks.disabledUsers.has(id) ? "now" : null,
    }),
  }),
};

export const mockCoreAuth = {
  assertSecondFactorEnrollmentAllowed: () => {
    if (featureCoreMocks.refuseEnrollment) {
      throw new LoginMethodError(featureCoreMocks.refuseEnrollment, 409);
    }
  },
  isSecondFactorAfterExternalLoginEnabled: () =>
    featureCoreMocks.coreSettings.second_factor_after_external_login === "true",
};

export const mockFreshCheck = {
  assertSecondFactorProved: async () => {
    if (!featureCoreMocks.factorProved) {
      throw new LoginMethodError("Confirm first", 403, "STEP_UP_REQUIRED");
    }
  },
};

export const mockLoginRateLimiter = {
  loginRateLimiter: {
    isLocked: (ip: string, key: string) => ({
      locked:
        (featureCoreMocks.failures.get(`${ip}|${key}`) ?? 0) >=
        featureCoreMocks.loginAttemptLimit,
      remainingTime: 60,
    }),
    recordFailedAttempt: (ip: string, key: string) => {
      const id = `${ip}|${key}`;
      featureCoreMocks.failures.set(
        id,
        (featureCoreMocks.failures.get(id) ?? 0) + 1,
      );
    },
    forgiveAttempt: (ip: string, key: string) => {
      const id = `${ip}|${key}`;
      featureCoreMocks.failures.set(
        id,
        (featureCoreMocks.failures.get(id) ?? 0) - 1,
      );
    },
  },
};

export const mockAuditLogger = {
  logAudit: async (entry: { action: string; details?: string }) => {
    featureCoreMocks.audits.push({
      action: entry.action,
      details: entry.details,
    });
  },
};

type Sqlite = InstanceType<typeof Database>;

export interface FeatureServer {
  sqlite: Sqlite;
  /** Migration ids this start applied. */
  applied: string[];
  ctx: FeatureContext;
  notifications: PluginNotification[];
  services: Array<{ service: string; implementation: object }>;
  logs: Array<{ level: string; message: string }>;
  permissions: Set<string>;
  /** Where the router listens, for raw requests (pages, redirects). */
  url: string;
  request: (
    method: string,
    path: string,
    options?: {
      user?: string;
      body?: unknown;
      headers?: Record<string, string>;
    },
    // Route bodies vary per test; asserting on them is the point.
  ) => Promise<{ status: number; body: any }>;
  close: () => Promise<void>;
}

interface StartFeatureOptions {
  manifest: PluginManifest;
  migrations?: FeatureMigrations;
  load: () => Promise<BuiltInFeatureModule>;
  users?: string[];
  /** Runs after core's stub tables exist, before the feature's migrations. */
  before?: (sqlite: Sqlite) => void;
  /** Short permission names the acting user holds. */
  permissions?: string[];
  headers?: Record<string, string>;
  /** The plugin was off or missing before it became built in. */
  pluginWasOff?: boolean;
  /**
   * Core's own services on the test's database, for a feature that needs more
   * than the fake context has. Logs, routes, services and alerts stay fake.
   */
  coreServices?: boolean;
}

function stubCoreTables(sqlite: Sqlite): void {
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(
    "CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL DEFAULT '', is_admin INTEGER NOT NULL DEFAULT 0)",
  );
  sqlite.exec(
    "CREATE TABLE ssh_data (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)",
  );
  sqlite.exec(
    "CREATE TABLE plugin_migrations (plugin_id TEXT NOT NULL, migration_id TEXT NOT NULL, checksum TEXT NOT NULL, UNIQUE (plugin_id, migration_id))",
  );
}

/** Core's migration runner over this database's plugin_migrations rows. */
function sqliteRunner(sqlite: Sqlite): MigrationRunner {
  return {
    dialect: "sqlite",
    listApplied: async (pluginId) =>
      sqlite
        .prepare(
          "SELECT migration_id AS migrationId, checksum FROM plugin_migrations WHERE plugin_id = ?",
        )
        .all(pluginId) as Array<{ migrationId: string; checksum: string }>,
    execute: async (statements) => {
      for (const statement of statements) sqlite.exec(statement);
    },
    record: async (pluginId, migration) => {
      sqlite
        .prepare(
          "INSERT INTO plugin_migrations (plugin_id, migration_id, checksum) VALUES (?, ?, ?)",
        )
        .run(pluginId, migration.id, migration.checksum);
    },
  };
}

/**
 * Applies a feature's SQLite migrations the way core does at start: the
 * ones already recorded are skipped, a changed one throws.
 */
function applyFeatureMigrations(
  sqlite: Sqlite,
  pluginId: string,
  migrations: FeatureMigrations | undefined,
): Promise<string[]> {
  return applyMigrationList(
    pluginId,
    migrationsFromSource(migrations?.sqlite ?? []),
    sqliteRunner(sqlite),
    { bundled: true },
  );
}

/** The context core gives the feature, disposed with the rest at close. */
async function realContext(
  manifest: PluginManifest,
  disposers: Array<() => void | Promise<void>>,
): Promise<FeatureContext> {
  const { createPluginHandle } = await import("../../plugins/ctx.js");
  const { createFeatureContext } = await import("../../features/context.js");
  const handle = createPluginHandle(manifest.id, { activate: () => undefined });
  disposers.push(() => handle.bag.disposeAll());
  return createFeatureContext(manifest, handle);
}

export async function startFeature(
  options: StartFeatureOptions,
): Promise<FeatureServer> {
  featureCoreMocks.reset();
  featureCoreMocks.grants.set(
    options.manifest.id,
    options.manifest.capabilities,
  );
  resetAuthRegistryForTests();

  const sqlite = new Database(":memory:");
  stubCoreTables(sqlite);
  options.before?.(sqlite);
  const applied = await applyFeatureMigrations(
    sqlite,
    options.manifest.id,
    options.migrations,
  );
  for (const user of options.users ?? ["user-1", "user-2"]) {
    sqlite
      .prepare("INSERT OR IGNORE INTO users (id, username) VALUES (?, ?)")
      .run(user, user);
  }

  const id = options.manifest.id;
  const client = drizzle(sqlite);
  // A test file may mock the connection with only the part it needs.
  if ("setDatabase" in connection) {
    connection.setDatabase(client as unknown as PortableDatabase, sqlite);
  }
  const settings = new Map<string, unknown>();
  for (const entry of options.manifest.contributes?.settings?.admin ?? []) {
    if ("default" in entry) settings.set(entry.key, entry.default);
  }
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const disposers: Array<() => void | Promise<void>> = [];
  const notifications: PluginNotification[] = [];
  const services: FeatureServer["services"] = [];
  const logs: FeatureServer["logs"] = [];
  const permissions = new Set(options.permissions ?? []);
  let router: Router | null = null;
  let wasOff = options.pluginWasOff === true;

  const log = (level: string) => (message: string) => {
    logs.push({ level, message });
  };

  const kv = new Map<string, unknown>();
  const events = new Map<string, Set<(payload: unknown) => void>>();
  const later = (timer: ReturnType<typeof setTimeout>) => {
    timer.unref?.();
    const stop = () => clearTimeout(timer);
    disposers.push(stop);
    return stop;
  };

  const fakes: Partial<FeatureContext> = {
    log: {
      debug: log("debug"),
      info: log("info"),
      warn: log("warn"),
      error: log("error"),
    },
    http: {
      router: () => (router = express.Router()),
    },
    ws: {
      route: () => undefined,
      upgrade: () => undefined,
    },
    notify: {
      send: async (notification) => {
        notifications.push(notification);
        return { recipients: 1, delivered: 1, failures: [] };
      },
      serve: () => undefined,
    },
    services: {
      provide: (service, implementation) => {
        services.push({ service, implementation });
      },
    } as Partial<FeatureContext["services"]> as FeatureContext["services"],
    disposables: {
      add: (dispose) => {
        disposers.push(dispose);
      },
    },
    pluginWasOff: {
      get: async () => wasOff,
      clear: async () => {
        wasOff = false;
      },
    },
  };

  // Only what the features tested here use.
  const partial: Partial<FeatureContext> = {
    ...fakes,
    id,
    manifest: options.manifest,
    db: {
      define: (definition) => buildTable(id, definition) as never,
      client: () => client as never,
      dialect: "sqlite",
    },
    settings: {
      get: async (key) => settings.get(key) as never,
      set: async (key, value) => {
        settings.set(key, value);
        for (const listener of listeners.get(key) ?? []) listener(value);
      },
      onChange: (key, listener) => {
        const set = listeners.get(key) ?? new Set();
        set.add(listener);
        listeners.set(key, set);
        return () => set.delete(listener);
      },
    } as Partial<FeatureContext["settings"]> as FeatureContext["settings"],
    permissions: {
      has: async (userId, permission) =>
        !!userId && permissions.has(permission),
      usersWith: async (permission) =>
        new Set(permissions.has(permission) ? (options.users ?? []) : []),
    },
    kv: {
      get: async (key) => kv.get(key) ?? null,
      set: async (key, value) => {
        kv.set(key, value);
      },
    } as Partial<FeatureContext["kv"]> as FeatureContext["kv"],
    events: {
      emit: (topic, payload) => {
        for (const listener of events.get(topic) ?? []) listener(payload);
      },
      on: (topic, listener) => {
        const set = events.get(topic) ?? new Set();
        set.add(listener);
        events.set(topic, set);
        return () => set.delete(listener);
      },
    },
    schedule: {
      every: (ms, run) => later(setInterval(() => void run(), ms)),
      after: (ms, run) => later(setTimeout(() => void run(), ms)),
    } as Partial<FeatureContext["schedule"]> as FeatureContext["schedule"],
  };

  // Core modules are loaded here: test files swap parts of them with the mocks
  // above, so this file cannot import them itself.
  const ctx = (
    options.coreServices
      ? { ...(await realContext(options.manifest, disposers)), ...fakes }
      : partial
  ) as FeatureContext;
  const { createFeatureAuth } = await import("../../features/auth.js");
  Object.assign(ctx, { auth: createFeatureAuth(ctx) });
  const module = await options.load();
  try {
    await module.start(ctx);
  } catch (error) {
    // The runtime disposes what a failed start left behind; so does this.
    for (const dispose of disposers.reverse()) await dispose();
    sqlite.close();
    throw error;
  }

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const user = req.header("x-test-user");
    if (!user) return next();
    (req as typeof req & { userId?: string }).userId = user;
    runAsActor(user, "request", () => next());
  });
  app.use((req, res, next) =>
    router ? router(req, res, next) : res.status(404).end(),
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  return {
    sqlite,
    applied,
    ctx,
    notifications,
    services,
    logs,
    permissions,
    url: `http://127.0.0.1:${port}`,
    async request(
      method,
      path,
      { user = "user-1", body: given, headers } = {},
    ) {
      const body = method === "GET" ? undefined : given;
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          ...(user ? { "x-test-user": user } : {}),
          ...options.headers,
          ...headers,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      for (const dispose of disposers.reverse()) await dispose();
      await module.stop?.();
      sqlite.close();
    },
  };
}
