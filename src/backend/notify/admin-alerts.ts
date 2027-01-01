/**
 * Tells every admin about changes that matter if an admin account is taken
 * over: new admins, role and plugin changes, sign-in settings, API keys.
 * Built on the audit log, so anything audited this way alerts, and lives in
 * core so turning a plugin off can't silence it.
 */

import { onAuditEntry, type AuditHookEntry } from "../audit/audit-hooks.js";
import { sendCoreAlert } from "./core-notify.js";
import { loadedPlugins } from "../plugins/loaded.js";

const BATCH_MS = 3000;
const MAX_LINES = 20;

const SIGN_IN_CAPABILITIES = ["auth:provide", "auth:policy"];

/** The settings by the names the Settings page gives them. */
const SETTING_NAMES: Record<string, string> = {
  allow_registration: "Allow user registration",
  allow_password_login: "Allow password login",
  allow_password_reset: "Allow password reset",
  external_auto_provision: "Auto-create external accounts",
  external_signup_approval: "Approve new SSO accounts",
  second_factor_after_external_login:
    "Ask for a second factor after external logins",
  allow_credential_storage: "Allow saving passwords and keys",
  host_key_trust_on_first_use: "Trust new host keys without a prompt",
  admin_host_bypass: "Admins can open every user's hosts",
  admin_hold_minutes: "Wait before risky admin changes",
  password_min_length: "Minimum password length",
  password_breach_check: "Refuse breached passwords",
  sign_in_message: "Sign-in message",
  trash_days: "Keep deleted items for",
};

const SETTING_UNITS: Record<string, string> = {
  admin_hold_minutes: " minutes",
  trash_days: " days",
};

function describeSetting(entry: AuditHookEntry): string {
  const key = target(entry);
  const name = `"${SETTING_NAMES[key] ?? key}"`;
  const value = String(detail(entry, "value") ?? "");
  if (key === "sign_in_message")
    return `${entry.username} ${value ? "changed" : "removed"} the ${name}`;
  if (value === "true" || value === "false")
    return `${entry.username} turned ${value === "true" ? "on" : "off"} ${name}`;
  return `${entry.username} set ${name} to ${value}${SETTING_UNITS[key] ?? ""}`;
}

type Describe = (entry: AuditHookEntry) => string | null;

function detail<T = unknown>(entry: AuditHookEntry, key: string): T | null {
  if (!entry.details) return null;
  try {
    const parsed = JSON.parse(entry.details) as Record<string, unknown>;
    return (parsed?.[key] as T) ?? null;
  } catch {
    return null;
  }
}

function target(entry: AuditHookEntry): string {
  return entry.resourceName || entry.resourceId || "unknown";
}

function roleHolder(entry: AuditHookEntry): string {
  return (
    detail(entry, "targetUsername") ?? detail(entry, "targetUserId") ?? "a user"
  );
}

/** Whether a running or installed plugin can change how people sign in. */
async function isSignInPlugin(pluginId: string): Promise<boolean> {
  try {
    const plugin = loadedPlugins()
      .list()
      .find((item) => item.id === pluginId);
    return !!plugin?.manifest.capabilities.some((capability) =>
      SIGN_IN_CAPABILITIES.includes(capability),
    );
  } catch {
    return false;
  }
}

const DESCRIBE: Record<string, Describe> = {
  make_admin: (e) => `${e.username} made ${target(e)} an admin`,
  remove_admin: (e) => `${e.username} removed admin from ${target(e)}`,
  plugin_make_admin: (e) => `${e.username} made ${target(e)} an admin`,
  plugin_remove_admin: (e) => `${e.username} removed admin from ${target(e)}`,
  plugin_user_delete: (e) => `${e.username} deleted the account ${target(e)}`,
  admin_reset_password: (e) =>
    `${e.username} reset the password of ${target(e)}`,
  admin_reset_second_factors: (e) =>
    `${e.username} removed the second factors of ${target(e)}`,
  create_role: (e) => `${e.username} created the role ${target(e)}`,
  update_role: (e) =>
    detail(e, "permissions")
      ? `${e.username} changed the permissions of the role ${target(e)}`
      : `${e.username} changed the role ${target(e)}`,
  delete_role: (e) => `${e.username} deleted the role ${target(e)}`,
  assign_role: (e) =>
    `${e.username} gave the role ${target(e)} to ${roleHolder(e)}`,
  remove_role: (e) =>
    `${e.username} took the role ${target(e)} from ${roleHolder(e)}`,
  create_server_backup: (e) =>
    `${e.username} made a full backup of the server (${target(e)})`,
  download_server_backup: (e) =>
    `${e.username} downloaded the server backup ${target(e)}`,
  delete_server_backup: (e) =>
    `${e.username} deleted the server backup ${target(e)}`,
  restore_server_backup: (e) =>
    `The server was restored from a backup made on ${String(detail(e, "createdAt")).slice(0, 10)}`,
  install_plugin: (e) => `${e.username} installed the plugin ${target(e)}`,
  install_plugin_from_file: (e) =>
    `${e.username} installed the plugin ${target(e)} from a file`,
  update_plugin: (e) => `${e.username} updated the plugin ${target(e)}`,
  switch_plugin_registry: (e) =>
    `${e.username} moved the plugin ${target(e)} to the ${detail(e, "registryId")} registry`,
  restore_bundled_plugin: (e) =>
    `${e.username} restored the bundled plugin ${target(e)}`,
  enable_plugin: (e) => `${e.username} turned on the plugin ${target(e)}`,
  grant_plugin_capability: (e) =>
    `${e.username} gave the plugin ${target(e)} the capability ${detail(e, "capability")}`,
  add_plugin_registry: (e) =>
    `${e.username} added the plugin registry ${target(e)}`,
  enable_plugin_registry: (e) =>
    `${e.username} turned on the plugin registry ${target(e)}`,
  plugin_developer_mode: (e) =>
    detail(e, "enabled") === true
      ? `${e.username} turned on plugin developer mode`
      : null,
  update_auth_setting: describeSetting,
  create_api_key: (e) =>
    `${e.username} created the API key ${target(e)} for ${detail(e, "targetUsername") ?? "a user"}`,
  change_credential_on_hosts: (e) =>
    `${e.username} is changing the ${detail(e, "kind") === "key" ? "key" : "password"} ${target(e)} on ${detail(e, "hosts") === 1 ? "1 host" : `${detail(e, "hosts")} hosts`}`,
  update_allowed_addresses: (e) =>
    `${e.username} changed the addresses this server can be used from`,
  recovery_allow_all_addresses: () =>
    "Someone on the server removed the allowed address list",
  revoke_everyone_sessions: (e) => `${e.username} signed everyone out`,
  user_pending_approval: (e) =>
    `${target(e)} signed in for the first time and is waiting for approval`,
  disable_user: (e) => `${e.username} turned off the account ${target(e)}`,
  create_user_invite: (e) =>
    detail(e, "makeAdmin") === true
      ? `${e.username} made an invite link that creates an admin`
      : null,
  admin_hold_failed: (e) =>
    `A waiting admin change could not be applied: ${detail(e, "summary")}`,
  revocation_check_failed: () =>
    "The plugin revocation list could not be checked. Revoked plugins may keep running until it works again",
  recovery_reset_second_factor: (e) =>
    `Someone on the server removed the second factors of ${target(e)}`,
  recovery_revoke_sessions: (e) =>
    `Someone on the server signed out ${target(e)}`,
};

/** Lines that only matter when the plugin changes how people sign in. */
const SIGN_IN_PLUGIN_ACTIONS: Record<string, Describe> = {
  disable_plugin: (e) =>
    `${e.username} turned off the sign-in plugin ${target(e)}`,
  uninstall_plugin: (e) =>
    `${e.username} removed the sign-in plugin ${target(e)}`,
  update_plugin_settings: (e) =>
    `${e.username} changed the settings of the sign-in plugin ${target(e)}`,
};

/** What an admin alert says about this line, or null for none. */
export async function describeAuditEntry(
  entry: AuditHookEntry,
): Promise<string | null> {
  const failureAllowed =
    entry.action === "revocation_check_failed" ||
    entry.action === "admin_hold_failed";
  if (!entry.success && !failureAllowed) return null;
  const direct = DESCRIBE[entry.action];
  if (direct) return direct(entry);
  const signIn = SIGN_IN_PLUGIN_ACTIONS[entry.action];
  if (signIn && entry.resourceId && (await isSignInPlugin(entry.resourceId))) {
    return signIn(entry);
  }
  return null;
}

let pending: { line: string; userId: string | null }[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let stop: (() => void) | null = null;

async function flush(): Promise<void> {
  flushTimer = null;
  const lines = pending;
  pending = [];
  if (lines.length === 0) return;
  const shown = lines.slice(0, MAX_LINES).map((entry) => entry.line);
  const author = lines[0].userId;
  const sameAuthor = lines.every((entry) => entry.userId === author);
  const more = lines.length - shown.length;
  await sendCoreAlert({
    title:
      lines.length === 1
        ? "Security change on this server"
        : `${lines.length} security changes on this server`,
    body:
      shown.join("\n") +
      (more > 0 ? `\nand ${more} more. See the audit log.` : ""),
    severity: "warning",
    category: "termix.admin-change",
    audience: "admins",
    // Who did it, so the app does not pop their own change up to them.
    ...(author && sameAuthor ? { context: { sourceId: author } } : {}),
  });
}

async function handle(entry: AuditHookEntry): Promise<void> {
  const line = await describeAuditEntry(entry);
  if (!line) return;
  pending.push({ line, userId: entry.userId ?? null });
  // Changes made together (update all) arrive as one alert.
  if (!flushTimer) {
    flushTimer = setTimeout(() => void flush(), BATCH_MS);
    flushTimer.unref?.();
  }
}

export function startAdminAlerts(): void {
  if (stop) return;
  stop = onAuditEntry((entry) => {
    void handle(entry).catch(() => undefined);
  });
}

/** Test seam: sends what is waiting right away. */
export async function flushAdminAlertsForTests(): Promise<void> {
  if (flushTimer) clearTimeout(flushTimer);
  await flush();
}

export function stopAdminAlerts(): void {
  stop?.();
  stop = null;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  pending = [];
}
