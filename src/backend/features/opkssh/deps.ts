import type { Request } from "express";
import type {
  PluginBinarySpec,
  PluginProcessHandle,
} from "../../plugins/sdk/backend.js";
import type { FeatureLog } from "../types.js";

/**
 * What OPKSSH needs from core beyond the feature context. index.ts builds
 * the real one; tests pass fakes.
 */
export interface OpksshDeps {
  log: FeatureLog;
  /** Seals for "opkssh", so values the plugin wrote still open. */
  seal(value: string): Promise<string>;
  unseal(value: unknown): Promise<string | null>;
  /** DATA_DIR/plugin-data/opkssh, where config.yml and the binary live. */
  dataDir(): string;
  /** The signed-in user of the request being served. */
  actor(): string | undefined;
  canConnect(userId: string, hostId: number): Promise<boolean>;
  /** This install's base URL for a request, base path included. */
  baseUrl(req: Request): string;
  /** Spawns without a shell; nothing secret goes in args. */
  run(file: string, args: string[]): Promise<PluginProcessHandle>;
  ensureBinary(spec: PluginBinarySpec): Promise<string>;
  persist(options?: { lazy?: boolean }): Promise<void>;
  /** The drizzle handle for the tokens table. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client(): any;
}
