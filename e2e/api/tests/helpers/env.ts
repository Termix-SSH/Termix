import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Logins of the test host, from a file outside the repo. Real environment
 * variables win. TERMIX_E2E_ENV names another file.
 */
const file =
  process.env.TERMIX_E2E_ENV ??
  path.join(os.homedir(), ".config/termix/e2e.env");
if (fs.existsSync(file)) process.loadEnvFile(file);

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Put it in ${file}`);
  return value;
}

/** The host every test connects to. It has Docker, and VNC on port 5901. */
export const target = {
  host: need("E2E_SSH_HOST"),
  port: Number(process.env.E2E_SSH_PORT ?? 22),
  user: need("E2E_SSH_USER"),
  password: need("E2E_SSH_PASSWORD"),
  vncPassword: process.env.E2E_VNC_PASSWORD,
  vncPort: Number(process.env.E2E_VNC_PORT ?? 5901),
};

/** The server to test. Without one the suite starts its own. */
export const givenUrl = process.env.TERMIX_E2E_URL?.replace(/\/$/, "");

/** An admin on that server. Made on a server the suite starts. */
export const admin = {
  username: process.env.TERMIX_E2E_USER ?? "e2e-admin",
  password: process.env.TERMIX_E2E_PASS ?? "E2e-Passw0rd!admin",
};
