/**
 * Features built into core.
 *
 * A built-in feature keeps a plugin's id, tables, settings, permissions and
 * URLs so an upgraded server sees the same data, but it runs in the main
 * process with a small plain context instead of the plugin sandbox.
 */

import type { RequestHandler, Router } from "express";
import type {
  SQLiteColumn,
  SQLiteTableWithColumns,
} from "drizzle-orm/sqlite-core";
import type {
  PluginCredentials,
  PluginDesktopLocal,
  PluginViewGrantRequest,
  PluginHosts,
  PluginHostShareLevel,
  PluginHostStatusApi,
  PluginConnectPolicyProvider,
  PluginFetch,
  PluginHostLockProvider,
  PluginNotification,
  PluginNotifyHub,
  PluginNotifyResult,
  PluginRouterOptions,
  PluginSchedule,
  PluginSettings,
  PluginSyncHost,
  PluginSyncProvider,
  PluginWebSocketHandler,
  PluginWebSocketOptions,
} from "../plugins/sdk/backend.js";
import type { PluginTableDefinition } from "../plugins/sdk/db.js";
import type { PluginManifest } from "../plugins/manifest.js";
import type { RawUpgradeHandler } from "../plugins/ws.js";
import type { DatabaseDialect } from "../database/db/dialect.js";
import type { PortableDatabase } from "../database/repositories/database-context.js";
import type { SyncEntityRegistration } from "../plugins/sdk/backend.js";
import type { OwnAuditEntry } from "../plugins/audit-calls.js";
import type { CoreSyncEntityOptions } from "../plugins/sync-registry.js";
import type { createOwnKv, createOwnSecrets } from "../plugins/own-api.js";
import type { createOwnActions } from "../operations/own-actions.js";
import type { createHostWrites } from "../hosts/host-writes.js";
import type { createHostTransfer } from "../hosts/import/host-transfer.js";
import type { ActivityProvider } from "../plugins/activity-provider.js";
import type {
  SavedSchedule,
  SavedScheduleOptions,
} from "../schedule/saved-schedules.js";
import type { FeatureAuth } from "./auth.js";
import type { FeatureSsh } from "./ssh.js";

/** Migration SQL per dialect, the same text the plugin shipped as files. */
export type FeatureMigrations = Record<
  DatabaseDialect,
  ReadonlyArray<{ id: string; sql: string }>
>;

export interface BuiltInFeatureModule {
  start(ctx: FeatureContext): void | Promise<void>;
  stop?(): void | Promise<void>;
}

export interface BuiltInFeature {
  manifest: PluginManifest;
  migrations?: FeatureMigrations;
  /** Imported only when the feature starts. */
  load: () => Promise<BuiltInFeatureModule>;
  /** Turns itself off when its plugin was off or missing before the upgrade. */
  keepsPluginOff?: boolean;
}

export interface FeatureLog {
  debug(message: string): void;
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

/** The drizzle table behind a p_<id>_ table, typed by the row it holds. */
export type FeatureTable<Row> = SQLiteTableWithColumns<{
  name: string;
  schema: undefined;
  dialect: "sqlite";
  columns: {
    [Key in keyof Row & string]: SQLiteColumn<{
      name: Key;
      tableName: string;
      dataType: "custom";
      columnType: "SQLiteCustomColumn";
      data: NonNullable<Row[Key]>;
      driverParam: unknown;
      notNull: false;
      hasDefault: true;
      isPrimaryKey: false;
      isAutoincrement: false;
      hasRuntimeDefault: false;
      enumValues: undefined;
      baseColumn: never;
      identity: undefined;
      generated: undefined;
    }>;
  };
}>;

export interface FeatureDatabase {
  /** Builds the p_<id>_<name> table object for queries. */
  define<Row>(definition: PluginTableDefinition): FeatureTable<Row>;
  client(): PortableDatabase;
  persist(options?: { lazy?: boolean }): Promise<void>;
  readonly dialect: DatabaseDialect;
}

/**
 * Core's services for one feature. The same member names a plugin's ctx has,
 * without its capability checks: what is left are the rules that hold for
 * everyone (RBAC, connect rules, sealed secrets, audit).
 */
export interface FeatureContext {
  readonly id: string;
  readonly manifest: PluginManifest;
  readonly log: FeatureLog;
  readonly db: FeatureDatabase;
  /** Small JSON values kept for this feature. */
  readonly kv: ReturnType<typeof createOwnKv>;
  readonly files: {
    /** This feature's folder in the data dir, made on first use. */
    dataDir(): Promise<string>;
  };
  /** Sealed values of the acting user, and sealing for this feature's tables. */
  readonly secrets: ReturnType<typeof createOwnSecrets> & {
    seal(value: string): Promise<string>;
    /** Null when it was not sealed by this feature. */
    unseal(sealed: string): Promise<string | null>;
  };
  readonly events: {
    emit(topic: string, payload: unknown): void;
    on(
      topic: string,
      listener: (payload: unknown) => void | Promise<void>,
    ): () => void;
  };
  readonly http: {
    /** Mounted at /plugin-api/<id>/, signed in unless a path is public. */
    router(options?: PluginRouterOptions): Router;
  };
  readonly ws: {
    /** Mounted at /plugin-ws/<id>/<path>. */
    route(
      path: string,
      handler: PluginWebSocketHandler,
      options?: PluginWebSocketOptions,
    ): void;
    /** A raw upgrade at /plugin-ws/<id>/<path>, for code that owns its own WebSocketServer. */
    upgrade(
      path: string,
      handler: RawUpgradeHandler,
      options?: PluginWebSocketOptions,
    ): void;
  };
  readonly settings: Omit<PluginSettings, "readCore"> & {
    /** getAll("host", id) for many hosts in one query. */
    getAllForHosts(
      hostIds: number[],
    ): Promise<Map<number, Record<string, unknown>>>;
    /**
     * Every host value as this user gets it: the host's own, or their defaults
     * where the host follows them. Without a host, their defaults.
     */
    hostValuesFor(
      userId: string,
      hostId?: number,
    ): Promise<Record<string, unknown>>;
  };
  readonly permissions: {
    /** A short name is this feature's own permission. */
    has(
      userId: string | null | undefined,
      permission: string,
    ): Promise<boolean>;
    /** The same check for every account, in two queries. */
    usersWith(permission: string): Promise<Set<string>>;
  };
  /** The same check for the acting user, and as a route guard. */
  readonly rbac: {
    has(permission: string): Promise<boolean>;
    hasFor(userId: string, permission: string): Promise<boolean>;
    require(permission: string): RequestHandler;
  };
  /** The hosts the acting user can reach. */
  readonly hosts: Pick<
    PluginHosts,
    | "list"
    | "get"
    | "checkAccess"
    | "trackSession"
    | "recordActivity"
    | "probeTargets"
  > & {
    /** The host ids the actor has `level` ("connect") on, in one go. */
    withAccess(
      hostIds: Iterable<number>,
      level?: PluginHostShareLevel,
    ): Promise<Set<number>>;
  } & ReturnType<typeof createHostWrites> &
    ReturnType<typeof createHostTransfer> & {
      readonly status: Omit<PluginHostStatusApi, "provide">;
      /** Hosts this feature manages, which nobody else may change. */
      readonly locks: { provide(provider: PluginHostLockProvider): void };
      /** A say in who may connect. Core asks everyone, the strictest wins. */
      readonly connectPolicy: {
        provide(provider: PluginConnectPolicyProvider): void;
      };
      /** Where recent activity is stored. */
      readonly activity: { provide(provider: ActivityProvider): void };
    };
  readonly ssh: FeatureSsh;
  /** Plaintext logins for programs core does not run itself. */
  readonly credentials: Pick<
    PluginCredentials,
    "registerSecretResolver" | "resolveHostProtocol" | "resolveLogin"
  >;
  /** Login methods, second factors, SSH auth types and linked accounts. */
  readonly auth: FeatureAuth;
  /** An outbound request behind the net guard. */
  readonly fetch: PluginFetch;
  readonly schedule: PluginSchedule & {
    /**
     * Runs at a set time, in the user's time zone, and also after a restart.
     * `name` is saved with every schedule, so it can't change later.
     */
    saved(name: string, options: SavedScheduleOptions): SavedSchedule;
  };
  readonly operations: ReturnType<typeof createOwnActions>;
  readonly sync: {
    registerEntity(
      entity: SyncEntityRegistration,
      options?: Pick<CoreSyncEntityOptions, "onReplace">,
    ): void;
    /** Answers /sync/v2 and /sync/link. */
    provide(provider: PluginSyncProvider): void;
    readonly host: PluginSyncHost;
  };
  readonly desktop: {
    /** Whether the desktop app's main process answers. */
    available(): boolean;
    /** The user's own machine, on the desktop app's own backend only. */
    readonly local: PluginDesktopLocal;
    /** Lets the feature's page show one address to the person asking. */
    grantView(
      request: PluginViewGrantRequest,
    ): Promise<{ grant: string; expiresAt: number }>;
  };
  readonly notify: {
    send(notification: PluginNotification): Promise<PluginNotifyResult>;
    /** Takes every alert, stores it and delivers it. One feature does this. */
    serve(hub: PluginNotifyHub): void;
  };
  readonly services: {
    provide(
      service: string,
      implementation: object,
      options?: { name?: string },
    ): void;
    get<T extends object>(
      service: string,
      options?: { userId?: string; provider?: string },
    ): T;
    providers(service: string): string[];
  };
  readonly registry: {
    provide(key: string, value: unknown): void;
  };
  readonly audit: {
    record(entry: OwnAuditEntry): Promise<void>;
  };
  readonly disposables: {
    add(dispose: () => void | Promise<void>, label?: string): void;
  };
  /** Set once when the plugin was off or missing before it became built in. */
  readonly pluginWasOff: {
    get(): Promise<boolean>;
    clear(): Promise<void>;
  };
  /** Runs work as a user; the actor is what every host and SSH call uses. */
  asUser<T>(userId: string, fn: () => Promise<T> | T): Promise<T>;
  currentActor(): string | undefined;
}
