/**
 * Environment variables older versions read and this one does not. People
 * keep them in their compose files, so the log and the diagnostics report say
 * they can go.
 */
import { systemLogger } from "../logging/logger.js";

const RETIRED_ENV = [
  // Remote desktop on an external guacd, gone in 27.1.
  "REMOTE_DESKTOP_ENGINE",
  "GUACD_HOST",
  "GUACD_PORT",
  "GUACD_URL",
  "GUACD_TUNNEL_HOST",
  "GUACD_TUNNEL_PEERS",
  "GUACD_RECORDING_PATH",
  "GUACD_RECORDING_BACKEND_PATH",
  "GUACD_DRIVE_PATH",
  "GUACAMOLE_ENCRYPTION_KEY",
];

/** The names that are set, never their values. */
export function retiredEnvSet(env: NodeJS.ProcessEnv = process.env): string[] {
  return RETIRED_ENV.filter((name) => !!env[name]?.trim());
}

export function logRetiredEnv(env: NodeJS.ProcessEnv = process.env): void {
  const names = retiredEnvSet(env);
  if (names.length === 0) return;
  systemLogger.warn(
    `These environment variables no longer do anything and can be removed: ${names.join(", ")}`,
    { operation: "retired_env" },
  );
}
