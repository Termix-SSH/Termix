import { getPlace, placeOfFeature } from "./places";

export interface SettingsTarget {
  /** A place id, or `plugin:<id>` for an old plugin's page. */
  place: string;
  /** A setting to jump to on that place. */
  setting?: string;
}

/**
 * Section ids from before 27.1 that docs, plugins and saved tabs still use,
 * and where each one lives now.
 */
export const OLD_SECTION_IDS: Record<string, SettingsTarget> = {
  account: { place: "account" },
  security: { place: "account", setting: "account.twoStep" },
  "api-keys": { place: "account", setting: "account.apiKeys" },
  data: { place: "account", setting: "account.yourData" },
  interface: { place: "layout" },
  "host-list": { place: "hosts" },
  appearance: { place: "look" },
  layout: { place: "layout" },
  keybindings: { place: "shortcuts" },
  "interface-defaults": {
    place: "layout",
    setting: "layout.everyoneDefaults",
  },
  "admin-general": { place: "login" },
  updates: { place: "updates" },
  "admin-users": { place: "users" },
  "admin-access": { place: "users", setting: "users.accessReview" },
  "admin-sessions": { place: "security", setting: "security.sessions" },
  "admin-roles": { place: "users", setting: "users.roles" },
  "admin-host-defaults": {
    place: "connections",
    setting: "connections.hostDefaults",
  },
  "admin-branding": { place: "look", setting: "look.appName" },
  "admin-database": { place: "data" },
  "admin-ssl": { place: "security", setting: "security.tls" },
  "admin-api-keys": { place: "security", setting: "security.apiKeys" },
  "admin-audit-log": { place: "security", setting: "security.auditLog" },
};

/**
 * Where a requested section opens. New place ids pass through, old ids map
 * to their new place, and a built-in feature's old plugin page goes to the
 * place that holds its settings, the user's own ones first.
 */
export function resolveSection(
  section: string | undefined,
  isAdmin = false,
): SettingsTarget {
  if (!section) return { place: "account" };
  if (section.startsWith("place:") && getPlace(section.slice(6)))
    return { place: section.slice(6) };
  const old = OLD_SECTION_IDS[section];
  if (old) return old;
  if (getPlace(section)) return { place: section };
  if (section.startsWith("plugin:")) {
    const id = section.slice("plugin:".length);
    const own = placeOfFeature(id, "user");
    const server = placeOfFeature(id, "admin");
    const place =
      own ?? (isAdmin ? server : undefined) ?? (getPlace(id) ? id : undefined);
    if (place) return { place };
    if (server) return { place: "account" };
    return { place: section };
  }
  return { place: "account" };
}
