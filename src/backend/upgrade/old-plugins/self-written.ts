/**
 * What old plugins wrote on their own, with nobody using them. Found by
 * running every plugin of the 26.12.1 full image on an untouched install.
 * None of it counts as use. Empty values ({}, [], null, "") never count.
 */

/** Storage keys, by plugin id. */
export const SELF_WRITTEN_KV: Record<string, RegExp[]> = {
  dns: [/^daily:last$/],
  "login-security": [/^devices:/],
  "object-storage": [/^scan:last$/, /^down:/],
  "operations-center": [/^rulesSeeded$/],
  "reverse-proxy": [/^auth-key$/],
  "session-recording": [/^rules:seeded$/],
  "wake-on-lan": [/^enabled-saved-macs$/],
};

/**
 * Tables a plugin fills with starter rows. They count once a person added,
 * removed or edited a row (userColumn is set on rows a person wrote).
 */
export const SELF_WRITTEN_ROWS: Record<
  string,
  { rows: number; userColumn: string }
> = {
  p_operations_center_rules: { rows: 2, userColumn: "updated_by" },
  p_session_recording_rules: { rows: 8, userColumn: "created_by" },
};

/** Files in plugin-data/<id>, by plugin id. */
export const SELF_WRITTEN_FILES: Record<string, RegExp[]> = {
  uptime: [/^beats\.bin$/],
};
