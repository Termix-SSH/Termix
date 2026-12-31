import path from "node:path";
import dotenv from "dotenv";
import { systemLogger } from "../logging/logger.js";
import { envFilePath } from "../utils/env-file.js";

// Saved so HTTPS turned on in the app survives a restart. Set outside, they
// win, like in the Docker entrypoint, or HTTPS could never be turned off there.
const HTTPS_NAMES = new Set([
  "ENABLE_SSL",
  "SSL_PORT",
  "SSL_CERT_PATH",
  "SSL_KEY_PATH",
  "SSL_DOMAIN",
]);

/**
 * Loads DATA_DIR/.env into the environment. Its values win over the ones set
 * outside, since the data was sealed with the keys in there.
 */
export function loadSavedEnv(env: NodeJS.ProcessEnv = process.env): void {
  const saved: Record<string, string> = {};
  dotenv.config({
    path: path.resolve(envFilePath()),
    quiet: true,
    processEnv: saved,
  });
  const unused: string[] = [];
  for (const [name, value] of Object.entries(saved)) {
    const outside = env[name];
    if (outside !== undefined && HTTPS_NAMES.has(name)) continue;
    if (outside && value && outside !== value) unused.push(name);
    env[name] = value;
  }
  if (unused.length === 0) return;
  systemLogger.warn(
    `The value in DATA_DIR/.env is used, not the one set in the environment: ${unused.join(", ")}`,
    { operation: "saved_env_wins" },
  );
}
