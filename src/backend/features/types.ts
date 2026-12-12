/**
 * Features built into core.
 *
 * A built-in feature keeps a plugin's id, tables, settings, permissions and
 * URLs so an upgraded server sees the same data, but it runs in the main
 * process with a small plain context instead of the plugin sandbox.
 */

import type { Router } from "express";
import type {
  PluginNotification,
  PluginNotifyResult,
  PluginRouterOptions,
  PluginWebSocketHandler,
  PluginWebSocketOptions,
} from "@termix-ssh/plugin-sdk/backend";
import type { PluginTableDefinition } from "@termix-ssh/plugin-sdk/db";
import type { PluginManifest } from "../plugins/manifest.js";
import type { RawUpgradeHandler } from "../plugins/ws.js";
import type { DatabaseDialect } from "../database/db/dialect.js";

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

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface FeatureContext {
  readonly id: string;
  readonly manifest: PluginManifest;
  readonly log: FeatureLog;
  readonly db: {
    /** Builds the p_<id>_<name> table object for queries. */
    define<T = any>(definition: PluginTableDefinition): T;
    client<T = any>(): T;
    persist(options?: { lazy?: boolean }): Promise<void>;
    readonly dialect: DatabaseDialect;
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
  readonly settings: {
    get<T = unknown>(key: string): Promise<T | undefined>;
    set(key: string, value: unknown): Promise<void>;
    onChange(key: string, listener: (value: unknown) => void): () => void;
  };
  readonly permissions: {
    /** A short name is this feature's own permission. */
    has(
      userId: string | null | undefined,
      permission: string,
    ): Promise<boolean>;
  };
  readonly notify: {
    send(notification: PluginNotification): Promise<PluginNotifyResult>;
  };
  readonly services: {
    provide(
      service: string,
      implementation: object,
      options?: { name?: string },
    ): void;
  };
  readonly disposables: {
    add(dispose: () => void | Promise<void>, label?: string): void;
  };
  /** Set once when the plugin was off or missing before it became built in. */
  readonly pluginWasOff: {
    get(): Promise<boolean>;
    clear(): Promise<void>;
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
