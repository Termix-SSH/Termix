export type SettingData = {
  key: string;
  value: string;
};

const SECRET_SETTING_PREFIXES = [
  "reset_code_",
  "temp_reset_token_",
  "audit_log_forward_token",
];

// Server state an export or import must never carry: the audit chain's own
// records, the admin wait switch, the field reseal marker and the data keys of
// its users.
const PROTECTED_SETTING_PREFIXES = [
  "audit_chain_",
  "admin_hold_",
  "field_reseal_",
  "user_dek_",
  "user_encrypted_dek_",
  "user_kek_salt_",
];

// Keys that belong to this server alone: who signs its plugins and where they
// come from, changes that wait for a second admin, saved secrets and the notes
// the server keeps about itself.
const OWN_SETTINGS = new Set([
  "allow_password_login",
  "admin_host_bypass",
  "plugin_signers",
  "plugin_registries",
  "plugin_registry_synced_keys",
  "plugins_developer_mode",
  "plugins_uninstalled",
  "backup_private_endpoint_allowlist",
  "server_backup_schedule",
  "server_backup_history",
  "desktop_active_user",
  "termix_last_version",
  "old_plugins_after_update",
  "guacd_retired_notice",
  "revocation_check_failing",
  "disk_space_alerted",
]);

/** Whether an imported settings row may be written. */
export function isImportableSetting(key: string): boolean {
  if (OWN_SETTINGS.has(key)) return false;
  return ![...SECRET_SETTING_PREFIXES, ...PROTECTED_SETTING_PREFIXES].some(
    (prefix) => key.startsWith(prefix),
  );
}

/**
 * Global settings are instance config, not user data: only an admin's export
 * carries them (import only applies them for admins anyway), and never the
 * one-time reset codes or the audit forwarding token.
 */
export function selectExportableSettings(
  rows: SettingData[],
  isAdmin: boolean,
): SettingData[] {
  if (!isAdmin) return [];
  return rows.filter((row) => isImportableSetting(row.key));
}
