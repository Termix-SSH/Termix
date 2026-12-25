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
  if (!value)
    throw new Error(`${name} is not set. Put it in ${file}, see e2e/README.md`);
  return value;
}

/** Read on use, so knip can load the config without a test host. */
export const target = {
  get host() {
    return need("E2E_SSH_HOST");
  },
  port: Number(process.env.E2E_SSH_PORT ?? 22),
  get user() {
    return need("E2E_SSH_USER");
  },
  get password() {
    return need("E2E_SSH_PASSWORD");
  },
  get vncPassword() {
    return need("E2E_VNC_PASSWORD");
  },
};

/** The address people open. The suite starts its own server without one. */
export const givenUrl = process.env.TERMIX_E2E_URL?.replace(/\/$/, "");
export const OWN_PORT = Number(process.env.TERMIX_E2E_PORT ?? 5190);
export const baseUrl = givenUrl ?? `http://localhost:${OWN_PORT}`;

/** An admin that is there already, or the first account of an empty server. */
export const root = {
  username: process.env.TERMIX_E2E_USER ?? "e2e-root",
  password: process.env.TERMIX_E2E_PASS ?? "E2e-Passw0rd!root",
};
const made = "E2e-Passw0rd!made";
export const admin = { username: "e2e-admin", password: made };
export const normal = { username: "e2e-normal", password: made };
export const viewer = { username: "e2e-viewer", password: made };
/** Turns signing in with a code on and off, so no other test uses it. */
export const coded = { username: "e2e-coded", password: made };
/** Has no hosts yet. */
export const fresh = { username: "e2e-fresh", password: made };

export const FOLDER = "E2E";
export const HOSTS = {
  ssh: "E2E server",
  rdp: "E2E desktop",
  vnc: "E2E screen",
};
