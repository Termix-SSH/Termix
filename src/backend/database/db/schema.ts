import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
  foreignKey,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
import { users } from "./schema-users.js";

export * from "./schema-users.js";
export * from "./schema-plugins.js";

export const hosts = sqliteTable(
  "ssh_data",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    connectionType: text("connection_type").notNull().default("ssh"),
    name: text("name"),
    ip: text("ip").notNull(),
    port: integer("port").notNull(),
    username: text("username").notNull(),
    folder: text("folder"),
    // Sub-host nesting: a host acting as an organizational parent for other
    // hosts, mutually exclusive with folder (see host route validation).
    parentHostId: integer("parent_host_id").references(
      (): AnySQLiteColumn => hosts.id,
      { onDelete: "set null" },
    ),
    tags: text("tags"),
    pin: integer("pin", { mode: "boolean" }).notNull().default(false),
    // Manual drag-to-reorder position within a folder. Null means the host has
    // never been manually reordered; falls back to name sort in that case.
    sortOrder: integer("sort_order"),
    authType: text("auth_type").notNull(),
    shareSshAuth: integer("share_ssh_auth", { mode: "boolean" })
      .notNull()
      .default(false),
    forceKeyboardInteractive: text("force_keyboard_interactive"),

    password: text("password"),
    key: text("key", { length: 8192 }),
    keyPassword: text("key_password"),
    keyType: text("key_type"),
    sudoPassword: text("sudo_password"),

    credentialId: integer("credential_id").references(() => sshCredentials.id, { onDelete: "set null" }),
    overrideCredentialUsername: integer("override_credential_username", {
      mode: "boolean",
    }),
    jumpHosts: text("jump_hosts"),
    statusCheckEnabled: integer("status_check_enabled", { mode: "boolean" })
      .notNull()
      .default(true),
    statusCheckInterval: integer("status_check_interval"),
    // SSH connection options core's connect pipeline reads (keepalive,
    // legacy algorithms, agent, environment). JSON.
    sshOptions: text("ssh_options"),
    notes: text("notes"),
    // Name and value pairs the user adds, as JSON. Not secret.
    customFields: text("custom_fields"),
    // Marked as one to be careful with, so the app asks before harmful actions.
    careful: integer("careful", { mode: "boolean" }).notNull().default(false),
    // Hex color and Lucide icon name a layout may show next to the host.
    color: text("color"),
    icon: text("icon"),
    enableSsh: integer("enable_ssh", { mode: "boolean" }).notNull().default(true),

    sshPort: integer("ssh_port").default(22),

    useSocks5: integer("use_socks5", { mode: "boolean" }),
    socks5Host: text("socks5_host"),
    socks5Port: integer("socks5_port"),
    socks5Username: text("socks5_username"),
    socks5Password: text("socks5_password"),
    socks5ProxyChain: text("socks5_proxy_chain"),

    // null = use the desktop app's global default; "local" | "remote" pins
    // this specific host's SSH/Docker-console/Serial connections to originate
    // from the embedded local backend or a connected remote sync server.
    // Ignored for plugin protocols, which always need the remote server.
    connectionOrigin: text("connection_origin"),

    portKnockSequence: text("port_knock_sequence"),

    hostKeyFingerprint: text("host_key_fingerprint"),
    hostKeyType: text("host_key_type"),
    hostKeyAlgorithm: text("host_key_algorithm").default("sha256"),
    hostKeyFirstSeen: text("host_key_first_seen"),
    hostKeyLastVerified: text("host_key_last_verified"),
    hostKeyChangedCount: integer("host_key_changed_count").default(0),
    hostKeyChangedAt: text("host_key_changed_at"),
    // User who accepted the stored key, on this server only.
    hostKeyTrustedBy: text("host_key_trusted_by"),

    // Stable identity used to match this row across two independently-seeded
    // databases (the embedded backend and a connected remote server) during
    // sync -- local autoincrement ids collide across instances.
    syncId: text("sync_id").unique(),
    // Desktop only: a host kept on this device that never goes to the server.
    localOnly: integer("local_only", { mode: "boolean" }).notNull().default(false),
    // Desktop only: set on the read-only copy of a host someone shared with
    // the linked account. JSON with the share's owner and permission level.
    sharedSource: text("shared_source"),
    // Which host default keys this host sets itself, per namespace, as JSON:
    // {"core":["sshPort"],"<pluginId>":["key"]}. Null, or a missing
    // namespace, means not classified yet. Every other key follows the
    // defaults and its column holds the resolved value.
    defaultOverrides: text("default_overrides"),

    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  // Every host read is scoped by owner, so user_id carries the host list.
  //
  // `folder` is deliberately not indexed: on Postgres/MySQL an indexed text
  // column is generated as varchar(255), and folder holds a joined nested path
  // with no length cap, so indexing it would truncate deep hierarchies.
  (table) => [
    index("idx_ssh_data_user_id").on(table.userId),
    index("idx_ssh_data_parent_host").on(table.parentHostId),
    index("idx_ssh_data_credential").on(table.credentialId),
  ],
);


export const sshCredentials = sqliteTable(
  "ssh_credentials",
  {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  folder: text("folder"),
  tags: text("tags"),
  pin: integer("pin", { mode: "boolean" }).notNull().default(false),
  // Manual drag-to-reorder position within a folder. Null means the
  // credential has never been manually reordered; falls back to name sort
  // in that case, same convention as hosts.sortOrder.
  sortOrder: integer("sort_order"),
  authType: text("auth_type").notNull(),
  username: text("username"),
  password: text("password"),
  key: text("key", { length: 16384 }),
  privateKey: text("private_key", { length: 16384 }),
  publicKey: text("public_key", { length: 4096 }),
  keyPassword: text("key_password"),
  keyType: text("key_type"),
  detectedKeyType: text("detected_key_type"),

  certPublicKey: text("cert_public_key", { length: 8192 }),

  // When the password or key last changed, not the row. Null is unknown.
  secretChangedAt: text("secret_changed_at"),
  // "90", "180", "365" (days) or a date. Null is no reminder.
  secretReminder: text("secret_reminder"),
  // Kept on this server only, so a reminder repeats monthly and not more.
  secretReminderSentAt: text("secret_reminder_sent_at"),

  usageCount: integer("usage_count").notNull().default(0),
  lastUsed: text("last_used"),
  syncId: text("sync_id").unique(),
  sharedSource: text("shared_source"),
  localOnly: integer("local_only", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("idx_ssh_credentials_user_id").on(table.userId)],
);

export const sshCredentialUsage = sqliteTable(
  "ssh_credential_usage",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    credentialId: integer("credential_id")
      .notNull()
      .references(() => sshCredentials.id, { onDelete: "cascade" }),
    hostId: integer("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    usedAt: text("used_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_ssh_credential_usage_credential").on(table.credentialId),
    index("idx_ssh_credential_usage_user").on(table.userId),
  ],
);

// A host's login for a protocol a plugin declares (contributes.protocols),
// owned and encrypted like the host itself. `fields` holds the protocol's
// non-secret declared fields as JSON, `secret_fields` its secret ones.
export const hostProtocolAuth = sqliteTable(
  "host_protocol_auth",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    hostId: integer("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    protocol: text("protocol").notNull(),
    authType: text("auth_type").notNull().default("direct"),
    credentialId: integer("credential_id").references(() => sshCredentials.id, {
      onDelete: "set null",
    }),
    username: text("username"),
    password: text("password"),
    fields: text("fields"),
    secretFields: text("secret_fields"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("idx_host_protocol_auth_host_protocol").on(
      table.hostId,
      table.protocol,
    ),
    index("idx_host_protocol_auth_user").on(table.userId),
    index("idx_host_protocol_auth_credential").on(table.credentialId),
  ],
);

export const sshFolders = sqliteTable(
  "ssh_folders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color"),
    icon: text("icon"),
    // Manual drag-to-reorder position among sibling folders. Null falls back
    // to name sort, same convention as hosts.sortOrder.
    sortOrder: integer("sort_order"),
    syncId: text("sync_id").unique(),
    localOnly: integer("local_only", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("idx_ssh_folders_user_id").on(table.userId)],
);

// A saved host filter the sidebar shows like a folder.
export const smartFolders = sqliteTable(
  "smart_folders",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // Match mode and rules as JSON, read by types/smart-folders.ts.
    rules: text("rules").notNull(),
    syncId: text("sync_id").unique(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("idx_smart_folders_user_id").on(table.userId)],
);

// A host's setup, copied once into new hosts made from it.
export const hostTemplates = sqliteTable(
  "host_templates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // JSON without any secret, from hosts/templates/setup.ts.
    setup: text("setup").notNull(),
    syncId: text("sync_id").unique(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("idx_host_templates_user_id").on(table.userId)],
);

// When a user last opened a host and the OS its stats reported to them.
export const hostUsage = sqliteTable(
  "host_usage",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostId: integer("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    lastUsedAt: text("last_used_at"),
    os: text("os"),
  },
  (table) => [
    uniqueIndex("idx_host_usage_user_host").on(table.userId, table.hostId),
    index("idx_host_usage_host").on(table.hostId),
  ],
);

/**
 * Host defaults at one level. A host follows the deepest level that sets a
 * key: its folders (deepest first), then its owner, then the server, then the
 * built-in value. `scope_key` is "admin", "u:<userId>" or "f:<folderId>", so
 * the unique index holds for the admin level too.
 */
export const hostDefaults = sqliteTable(
  "host_defaults",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    level: text("level", { enum: ["admin", "user", "folder"] }).notNull(),
    scopeKey: text("scope_key").notNull(),
    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    folderId: integer("folder_id").references(() => sshFolders.id, {
      onDelete: "cascade",
    }),
    namespace: text("namespace").notNull(),
    key: text("key").notNull(),
    value: text("value"),
    updatedBy: text("updated_by"),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("idx_host_defaults_scope_key").on(
      table.scopeKey,
      table.namespace,
      table.key,
    ),
    index("idx_host_defaults_user").on(table.userId),
    index("idx_host_defaults_folder").on(table.folderId),
  ],
);

/**
 * A place hosts are imported from and kept in step with, like a Proxmox node.
 * `type` names the source type a feature registers; `config` holds that
 * type's own form fields and `secrets` its sealed ones, both as JSON.
 */
export const hostSources = sqliteTable(
  "host_sources",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    name: text("name").notNull(),
    config: text("config").notNull(),
    secrets: text("secrets"),
    // The login new hosts get. No username means the credential's own.
    authType: text("auth_type").notNull(),
    credentialId: integer("credential_id").references(() => sshCredentials.id, {
      onDelete: "set null",
    }),
    username: text("username"),
    folder: text("folder"),
    placement: text("placement", {
      enum: ["folder", "group", "parent"],
    }).notNull(),
    keepInSync: integer("keep_in_sync", { mode: "boolean" }).notNull(),
    intervalMinutes: integer("interval_minutes").notNull(),
    onGone: text("on_gone", { enum: ["keep", "tag", "delete"] }).notNull(),
    // Sources with the same scope list the same machines, like two nodes of
    // one cluster.
    scope: text("scope"),
    lastSyncAt: text("last_sync_at"),
    lastStatus: text("last_status", { enum: ["ok", "error"] }),
    // An i18n key with its values, as JSON.
    lastError: text("last_error"),
    failCount: integer("fail_count").notNull().default(0),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_host_sources_user").on(table.userId),
    index("idx_host_sources_credential").on(table.credentialId),
  ],
);

/**
 * One machine a source has seen. A row without a host is a machine that was
 * not picked, or whose host was deleted, so a sync does not add it again;
 * `waiting` means it was picked but has no address yet. `written` is what the
 * last sync wrote, which is how a field edited by hand is told apart.
 */
export const hostSourceLinks = sqliteTable(
  "host_source_links",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sourceId: integer("source_id")
      .notNull()
      .references(() => hostSources.id, { onDelete: "cascade" }),
    machineId: text("machine_id").notNull(),
    hostId: integer("host_id").references(() => hosts.id, {
      onDelete: "set null",
    }),
    waiting: integer("waiting", { mode: "boolean" }).notNull().default(false),
    written: text("written"),
    goneAt: text("gone_at"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("idx_host_source_links_machine").on(
      table.sourceId,
      table.machineId,
    ),
    index("idx_host_source_links_host").on(table.hostId),
  ],
);

export const hostAccess = sqliteTable(
  "host_access",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    hostId: integer("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),

    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: integer("role_id")
      .references(() => roles.id, { onDelete: "cascade" }),

    grantedBy: text("granted_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    permissionLevel: text("permission_level")
      .notNull()
      .default("connect"),

    expiresAt: text("expires_at"),

    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    lastAccessedAt: text("last_accessed_at"),
    accessCount: integer("access_count").notNull().default(0),
  },
  // Resolved on every host list request and every permission check, so all
  // three lookup shapes (by grantee, by role, by host) need to be indexed.
  (table) => [
    index("idx_host_access_user_id").on(table.userId),
    index("idx_host_access_role_id").on(table.roleId),
    index("idx_host_access_host_id").on(table.hostId),
    index("idx_host_access_expires_at").on(table.expiresAt),
  ],
);

export const sharedHostAuthOverrides = sqliteTable(
  "shared_host_auth_overrides",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    hostId: integer("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    protocol: text("protocol").notNull().default("ssh"),
    credentialId: integer("credential_id")
      .notNull()
      .references(() => sshCredentials.id, { onDelete: "cascade" }),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("shared_host_auth_overrides_host_user_protocol_unique").on(
      table.hostId,
      table.userId,
      table.protocol,
    ),
  ],
);

/**
 * A recipient's own login for the shared hosts in a folder ("Parent / Child")
 * and its subfolders. A host's own override still wins.
 */
export const sharedFolderAuthOverrides = sqliteTable(
  "shared_folder_auth_overrides",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    folder: text("folder").notNull(),
    protocol: text("protocol").notNull().default("ssh"),
    credentialId: integer("credential_id")
      .notNull()
      .references(() => sshCredentials.id, { onDelete: "cascade" }),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("shared_folder_auth_overrides_user_folder_protocol_unique").on(
      table.userId,
      table.folder,
      table.protocol,
    ),
  ],
);

export const sharedHostSecrets = sqliteTable(
  "shared_host_secrets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),

    hostAccessId: integer("host_access_id")
      .notNull()
      .references(() => hostAccess.id, { onDelete: "cascade" }),

    targetUserId: text("target_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    protocol: text("protocol").notNull().default("ssh"),
    sourceType: text("source_type").notNull().default("credential"),

    originalCredentialId: integer("original_credential_id").references(
      () => sshCredentials.id,
      { onDelete: "cascade" },
    ),

    encryptedUsername: text("encrypted_username"),
    encryptedAuthType: text("encrypted_auth_type"),
    encryptedPassword: text("encrypted_password"),
    encryptedKey: text("encrypted_key", { length: 16384 }),
    encryptedKeyPassword: text("encrypted_key_password"),
    encryptedKeyType: text("encrypted_key_type"),
    encryptedDomain: text("encrypted_domain"),
    // A plugin protocol's declared credential fields, JSON, encrypted.
    encryptedFields: text("encrypted_fields"),

    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  // Declared inline in the production DDL as UNIQUE(...), but never here,
  // so the generated Postgres and MySQL schemas allowed duplicates the
  // SQLite deployment forbids, and the upsert had nothing to conflict on.
  (table) => [
    uniqueIndex("idx_shared_host_secrets_scope").on(
      table.hostAccessId,
      table.targetUserId,
      table.protocol,
    ),
  ],
);

export const roles = sqliteTable("roles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  displayName: text("display_name").notNull(),
  description: text("description"),

  isSystem: integer("is_system", { mode: "boolean" })
    .notNull()
    .default(false),

  permissions: text("permissions"),

  createdAt: text("created_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const userRoles = sqliteTable(
  "user_roles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: integer("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
  
    grantedBy: text("granted_by").references(() => users.id, {
      onDelete: "set null",
    }),
    grantedAt: text("granted_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  // Declared inline in the production DDL as UNIQUE(...), but never here,
  // so the generated Postgres and MySQL schemas allowed duplicates the
  // SQLite deployment forbids, and the upsert had nothing to conflict on.
  //
  // The unique pair already serves lookups by user, since user_id leads it.
  // Listing a role's members starts from role_id, which it cannot serve.
  (table) => [
    uniqueIndex("idx_user_roles_user_role").on(table.userId, table.roleId),
    index("idx_user_roles_role_id").on(table.roleId),
  ],
);

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),

    // Nullable on purpose: the trail outlives the account, and username keeps the
    // entry attributable once the reference is gone.
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    username: text("username").notNull(),

    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    resourceName: text("resource_name"),

    details: text("details"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),

    success: integer("success", { mode: "boolean" }).notNull(),
    errorMessage: text("error_message"),

    timestamp: text("timestamp")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),

    // Each row's hash covers the one before, so an edit or a removed row shows.
    // Null on rows written before the chain existed.
    prevHash: text("prev_hash"),
    hash: text("hash"),
  },
  // This table only grows, and is always read newest-first with an optional
  // filter. Each composite leads with the filtered column so the same index
  // also satisfies the ORDER BY.
  (table) => [
    index("idx_audit_logs_timestamp").on(table.timestamp),
    index("idx_audit_logs_user_ts").on(table.userId, table.timestamp),
    index("idx_audit_logs_action_ts").on(table.action, table.timestamp),
    index("idx_audit_logs_resource_ts").on(table.resourceType, table.timestamp),
  ],
);

// Dangerous admin changes waiting out the cooling-off time.
export const adminHolds = sqliteTable(
  "admin_holds",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    // Ids and flags only, never secrets.
    payload: text("payload").notNull(),
    summary: text("summary").notNull(),
    requestedBy: text("requested_by").references(() => users.id, {
      onDelete: "set null",
    }),
    requestedByName: text("requested_by_name").notNull(),
    requestedAt: text("requested_at").notNull(),
    runsAt: text("runs_at").notNull(),
    status: text("status").notNull().default("pending"),
    decidedBy: text("decided_by"),
    decidedAt: text("decided_at"),
    error: text("error"),
  },
  (table) => [index("idx_admin_holds_status_runs").on(table.status, table.runsAt)],
);

export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenPrefix: text("token_prefix").notNull(),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    expiresAt: text("expires_at"),
    lastUsedAt: text("last_used_at"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    // JSON list. Null means full access, which every older key has.
    scopes: text("scopes"),
    // JSON list of host ids. Null means every host the user can reach.
    hostIds: text("host_ids"),
    // Runs what rules would send for approval. Never what they refuse.
    autoApprove: integer("auto_approve", { mode: "boolean" }).notNull().default(false),
    // JSON list of addresses and CIDR ranges. Null means from anywhere.
    allowedAddresses: text("allowed_addresses"),
  },
  (table) => [index("idx_api_keys_user_id").on(table.userId)],
);

// A link an admin hands out so someone can make an account.
export const userInvites = sqliteTable(
  "user_invites",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull(),
    note: text("note"),
    // JSON list of role ids given on sign up.
    roleIds: text("role_ids"),
    makeAdmin: integer("make_admin", { mode: "boolean" }).notNull().default(false),
    maxUses: integer("max_uses").notNull().default(1),
    uses: integer("uses").notNull().default(0),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (table) => [uniqueIndex("idx_user_invites_token_hash").on(table.tokenHash)],
);

export const operationRuns = sqliteTable(
  "operation_runs",
  {
    id: text("id").primaryKey(),
    actionId: text("action_id").notNull(),
    actionVersion: integer("action_version").notNull().default(1),
    pluginId: text("plugin_id").notNull(),
    pluginVersion: text("plugin_version").notNull(),

    // Nullable on purpose: history outlives the account, like audit_logs.
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    username: text("username").notNull(),

    origin: text("origin").notNull(),
    hostId: integer("host_id"),
    hostName: text("host_name"),
    batchId: text("batch_id"),
    dryRun: integer("dry_run", { mode: "boolean" }).notNull().default(false),
    risk: text("risk").notNull(),
    status: text("status").notNull(),
    summary: text("summary"),
    changed: integer("changed", { mode: "boolean" }),
    input: text("input"),
    // Only until the run ends, then wiped.
    sealedInput: text("sealed_input"),
    output: text("output"),
    undoInput: text("undo_input"),
    error: text("error"),
    errorCode: text("error_code"),
    undoOf: text("undo_of"),
    idempotencyKey: text("idempotency_key"),
    createdAt: text("created_at").notNull(),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
  },
  (table) => [
    index("idx_operation_runs_created").on(table.createdAt),
    index("idx_operation_runs_user_created").on(table.userId, table.createdAt),
    index("idx_operation_runs_host_created").on(table.hostId, table.createdAt),
    index("idx_operation_runs_status").on(table.status),
    index("idx_operation_runs_batch").on(table.batchId),
  ],
);

export const operationApprovals = sqliteTable(
  "operation_approvals",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => operationRuns.id, { onDelete: "cascade" }),
    requestedBy: text("requested_by"),
    reason: text("reason"),
    allowSelf: integer("allow_self", { mode: "boolean" })
      .notNull()
      .default(false),
    status: text("status").notNull(),
    decidedBy: text("decided_by"),
    comment: text("comment"),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    decidedAt: text("decided_at"),
  },
  (table) => [
    index("idx_operation_approvals_status").on(table.status, table.expiresAt),
    index("idx_operation_approvals_run").on(table.runId),
  ],
);

export const operationEvents = sqliteTable(
  "operation_events",
  {
    id: text("id").primaryKey(),
    eventId: text("event_id").notNull(),
    pluginId: text("plugin_id").notNull(),
    hostId: integer("host_id"),
    severity: text("severity"),
    payload: text("payload"),
    runId: text("run_id"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("idx_operation_events_created").on(table.createdAt),
    index("idx_operation_events_host_created").on(
      table.hostId,
      table.createdAt,
    ),
  ],
);

export const userOpenTabs = sqliteTable(
  "user_open_tabs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tabType: text("tab_type").notNull(),
    hostId: integer("host_id").references(() => hosts.id, {
      onDelete: "cascade",
    }),
    label: text("label").notNull(),
    tabOrder: integer("tab_order").notNull().default(0),
    backendSessionId: text("backend_session_id"),
    // The named group the tab was put in.
    tabGroup: text("tab_group"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("idx_user_open_tabs_user_id").on(table.userId)],
);

export const userPreferences = sqliteTable("user_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  reopenTabsOnLogin: integer("reopen_tabs_on_login", { mode: "boolean" })
    .notNull()
    .default(false),
  theme: text("theme"),
  fontSize: text("font_size"),
  accentColor: text("accent_color"),
  uiFont: text("ui_font"),
  dateFormat: text("date_format"),
  language: text("language"),
  storageMode: text("storage_mode"),
  commandPaletteEnabled: integer("command_palette_enabled", { mode: "boolean" }),
  showHostTags: integer("show_host_tags", { mode: "boolean" }),
  hostTrayOnClick: integer("host_tray_on_click", { mode: "boolean" }),
  pinAppRail: integer("pin_app_rail", { mode: "boolean" }),
  expandAppRailOnHover: integer("expand_app_rail_on_hover", {
    mode: "boolean",
  }),
  showPinAppRailButton: integer("show_pin_app_rail_button", {
    mode: "boolean",
  }),
  foldersCollapsed: integer("folders_collapsed", { mode: "boolean" }),
  disableUpdateCheck: integer("disable_update_check", { mode: "boolean" }),
  confirmTabClose: integer("confirm_tab_close", { mode: "boolean" }),
  hiddenRailTabs: text("hidden_rail_tabs"),
  compactHostView: integer("compact_host_view", { mode: "boolean" }),
  statusColorScheme: text("status_color_scheme"),
  customKeybindings: text("custom_keybindings"),
  layoutId: text("layout_id"),
  themeId: text("theme_id"),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

/**
 * The profile picture from a user's single sign-on, shrunk by the server and
 * kept so the browser never has to ask the provider for it.
 */
export const userPictures = sqliteTable("user_pictures", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  // The sign in that gave it, so only that one can take it away again.
  provider: text("provider").notNull(),
  // A small WebP, base64.
  data: text("data").notNull(),
  etag: text("etag").notNull(),
  // Off when the user would rather not be shown with it.
  shown: integer("shown", { mode: "boolean" }).notNull().default(true),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const hostSidebarPreferences = sqliteTable("host_sidebar_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  // JSON-encoded HostSidebarPreferences. No secrets in this blob, stored as
  // plain JSON.
  data: text("data").notNull(),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const credentialSidebarPreferences = sqliteTable(
  "credential_sidebar_preferences",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    // JSON-encoded CredentialSidebarPreferences. No secrets in this blob,
    // same convention as hostSidebarPreferences.data.
    data: text("data").notNull(),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
);

export const uiPreferences = sqliteTable("ui_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  // JSON-encoded UiPreferences (preset + per-area overrides + onboarding
  // state). No secrets in this blob, same convention as
  // hostSidebarPreferences.data.
  data: text("data").notNull(),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

/**
 * What a framed plugin registers, per user, client kind and plugin, so a new
 * browser or device skips booting every plugin's frame. No answers or values.
 */
export const frameRegistrations = sqliteTable(
  "frame_registrations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    client: text("client").notNull(),
    pluginId: text("plugin_id").notNull(),
    data: text("data").notNull(),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("idx_frame_registrations_user_client_plugin").on(
      table.userId,
      table.client,
      table.pluginId,
    ),
  ],
);

/**
 * What runs at a set time, one row per thing (`item`) of a feature (`kind`).
 * Only src/backend/schedule/saved-schedules.ts reads and writes it.
 */
export const savedSchedules = sqliteTable(
  "saved_schedules",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind").notNull(),
    item: text("item").notNull(),
    timing: text("timing").notNull(),
    nextRunAt: text("next_run_at").notNull(),
    lastRunAt: text("last_run_at"),
  },
  (table) => [
    uniqueIndex("idx_saved_schedules_kind_item").on(table.kind, table.item),
  ],
);

// --- sync begin ---
/**
 * One row per synced record a user owns, on both ends of a sync link.
 *
 * On a server, revision counts the record's changes and seq is the position
 * in the user's change feed, which is what a desktop's cursor points at. On a
 * linked desktop, revision is the last server revision this device saw and
 * hash is what the record looked like then, so a different hash now means a
 * local edit waiting to be pushed.
 */
export const syncRecords = sqliteTable(
  "sync_records",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    syncId: text("sync_id").notNull(),
    revision: integer("revision").notNull().default(0),
    seq: integer("seq").notNull().default(0),
    hash: text("hash"),
    deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
    // Desktop only: why the server refused the last push of this record, and
    // the hash that was refused, so the same content is not re-sent forever.
    error: text("error"),
    errorHash: text("error_hash"),
    // Desktop only, sealed: what this device could not store as it was sent.
    kept: text("kept"),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("idx_sync_records_user_entity_sync").on(
      table.userId,
      table.entityType,
      table.syncId,
    ),
    index("idx_sync_records_user_seq").on(table.userId, table.seq),
  ],
);

/**
 * Desktop only: a local edit that lost to a newer server edit. The server
 * version was applied; this keeps the local one so the user can pick it.
 */
export const syncConflicts = sqliteTable(
  "sync_conflicts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    syncId: text("sync_id").notNull(),
    localRow: text("local_row").notNull(),
    serverRevision: integer("server_revision").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("idx_sync_conflicts_user").on(table.userId)],
);

/**
 * Desktop only: a host's plugin settings as the server sent them, for a
 * plugin not running on this desktop. The host sends them back unchanged,
 * and they are written to the plugin's settings once it starts. `settings`
 * holds the plugin's values as JSON.
 */
export const syncPendingHostSettings = sqliteTable(
  "sync_pending_host_settings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    hostId: integer("host_id")
      .notNull()
      .references(() => hosts.id, { onDelete: "cascade" }),
    pluginId: text("plugin_id").notNull(),
    settings: text("settings").notNull(),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("idx_sync_pending_host_settings_host_plugin").on(
      table.hostId,
      table.pluginId,
    ),
  ],
);

/**
 * Desktop only: the server this install is linked to. One row at most.
 * Secrets (session token, proxy headers, basic auth) are encrypted with the
 * system key.
 */
export const syncLink = sqliteTable("sync_link", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  serverUrl: text("server_url").notNull(),
  serverName: text("server_name"),
  serverVersion: text("server_version"),
  sessionToken: text("session_token"),
  customHeaders: text("custom_headers"),
  basicAuth: text("basic_auth"),
  allowInvalidCertificate: integer("allow_invalid_certificate", {
    mode: "boolean",
  })
    .notNull()
    .default(false),
  remoteUserId: text("remote_user_id"),
  remoteUsername: text("remote_username"),
  // The linked account as the server describes it: roles, admin, permissions.
  account: text("account"),
  scope: text("scope"),
  knownTypes: text("known_types"),
  cursor: integer("cursor").notNull().default(0),
  status: text("status").notNull().default("idle"),
  lastError: text("last_error"),
  linkedAt: text("linked_at")
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
  lastSyncAt: text("last_sync_at"),
});
// --- sync end ---

// --- credential sharing ---

/**
 * Who may use or manage someone else's credential. "use" attaches it to
 * hosts and connects, "manage" also edits and re-shares it.
 */
export const credentialAccess = sqliteTable(
  "credential_access",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    credentialId: integer("credential_id")
      .notNull()
      .references(() => sshCredentials.id, { onDelete: "cascade" }),

    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    roleId: integer("role_id").references(() => roles.id, {
      onDelete: "cascade",
    }),

    grantedBy: text("granted_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    permissionLevel: text("permission_level").notNull().default("use"),

    expiresAt: text("expires_at"),

    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_credential_access_user_id").on(table.userId),
    index("idx_credential_access_role_id").on(table.roleId),
    index("idx_credential_access_credential_id").on(table.credentialId),
  ],
);

/**
 * A recipient's copy of a shared credential's secrets, re-encrypted under
 * the recipient's data key (the owner's key cannot be used by anyone else).
 * Rebuilt whenever the owner edits the credential; one row per grant and
 * recipient, like shared_host_secrets.
 */
export const sharedCredentialSecrets = sqliteTable(
  "shared_credential_secrets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    credentialAccessId: integer("credential_access_id").notNull(),
    targetUserId: text("target_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialId: integer("credential_id")
      .notNull()
      .references(() => sshCredentials.id, { onDelete: "cascade" }),

    encryptedUsername: text("encrypted_username"),
    authType: text("auth_type").notNull().default("password"),
    encryptedPassword: text("encrypted_password"),
    encryptedKey: text("encrypted_key", { length: 16384 }),
    encryptedKeyPassword: text("encrypted_key_password"),
    keyType: text("key_type"),
    publicKey: text("public_key", { length: 4096 }),
    certPublicKey: text("cert_public_key", { length: 8192 }),

    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    foreignKey({
      columns: [table.credentialAccessId],
      foreignColumns: [credentialAccess.id],
      name: "shared_cred_secrets_access_id_fk",
    }).onDelete("cascade"),
    uniqueIndex("idx_shared_credential_secrets_scope").on(
      table.credentialAccessId,
      table.targetUserId,
    ),
    index("idx_shared_credential_secrets_target").on(
      table.targetUserId,
      table.credentialId,
    ),
  ],
);

// --- folder access rules ---

/**
 * A standing share on a host folder. Sharing a folder fans out host_access
 * grants to the hosts in it today; this row is what makes hosts created in
 * or moved into the folder later inherit the same access.
 */
export const folderAccess = sqliteTable(
  "folder_access",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // The folder path as stored on hosts ("Parent / Child"); subfolders inherit.
    folder: text("folder").notNull(),

    userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
    roleId: integer("role_id").references(() => roles.id, {
      onDelete: "cascade",
    }),

    grantedBy: text("granted_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    permissionLevel: text("permission_level").notNull().default("connect"),
    expiresAt: text("expires_at"),

    createdAt: text("created_at")
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("idx_folder_access_owner_folder").on(table.ownerUserId, table.folder),
  ],
);

// --- trash ---

/**
 * A password or key being changed on many hosts. Both logins stay sealed here
 * until the owner is done with it, so a restart can tell which one a host has.
 */
export const credentialChanges = sqliteTable(
  "credential_changes",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // No foreign key: a host or login that is gone must not take the record.
    credentialId: integer("credential_id").notNull(),
    credentialName: text("credential_name").notNull(),
    // password or key.
    kind: text("kind").notNull(),
    // running, interrupted or ended.
    status: text("status").notNull(),
    // moving, swapped or apart, explained where the logins are moved.
    phase: text("phase").notNull().default("moving"),
    newCredentialId: integer("new_credential_id"),
    oldCredentialId: integer("old_credential_id"),
    // Given to the two saved logins, so a second try finds the first one.
    newSyncId: text("new_sync_id").notNull(),
    oldSyncId: text("old_sync_id").notNull(),
    oldSecret: text("old_secret", { length: 65535 }),
    newSecret: text("new_secret", { length: 65535 }),
    startedAt: text("started_at").notNull(),
    endedAt: text("ended_at"),
  },
  (table) => [index("idx_credential_changes_user").on(table.userId)],
);

export const credentialChangeHosts = sqliteTable(
  "credential_change_hosts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    changeId: text("change_id")
      .notNull()
      .references(() => credentialChanges.id, { onDelete: "cascade" }),
    hostId: integer("host_id").notNull(),
    name: text("name").notNull(),
    position: integer("position").notNull(),
    // waiting, changing, removing, done, kept or unsure.
    state: text("state").notNull().default("waiting"),
    reason: text("reason"),
    // The new key was on the host before, so it is not ours to take back.
    hadNewKey: integer("had_new_key", { mode: "boolean" }),
    // The host took its login from its folder or the user's defaults.
    followed: integer("followed", { mode: "boolean" }),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_credential_change_hosts_host").on(
      table.changeId,
      table.hostId,
    ),
  ],
);

/**
 * Deleted hosts, credentials and folders, kept until they expire. The rows
 * leave their own tables, so nothing that reads those can see them. `payload`
 * is every row as it was stored, secrets still sealed for the same ids.
 */
export const trashItems = sqliteTable(
  "trash_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // host, credential or folder.
    kind: text("kind").notNull(),
    // "purge" is a desktop's note to have the server drop its copy too.
    state: text("state").notNull().default("kept"),
    // The folder this was deleted with.
    parentId: integer("parent_id"),
    recordId: integer("record_id"),
    syncId: text("sync_id"),
    name: text("name").notNull(),
    detail: text("detail"),
    folder: text("folder"),
    deletedBy: text("deleted_by"),
    deletedAt: text("deleted_at").notNull(),
    payload: text("payload", { length: 4294967295 }),
  },
  (table) => [
    index("idx_trash_items_user").on(table.userId),
    index("idx_trash_items_parent").on(table.parentId),
  ],
);
