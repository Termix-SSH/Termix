/**
 * Moving an account to another server: everything a user owns is written to an
 * export, removed, and read back into another account. What comes back has to
 * be what left, with every number pointing at the new copy.
 *
 * A new table with a user column fails here until it is listed as travelling
 * or staying, and a new column of a travelling table until it is filled in.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../../trash/trash-world.js";

const manifests = vi.hoisted(
  () => [] as Array<{ state: string; manifest: unknown }>,
);
vi.mock("../../../plugins/loaded.js", () => ({
  loadedPlugins: () => ({
    list: () => manifests,
    get: (id: string) =>
      manifests.find((plugin) => (plugin.manifest as { id: string }).id === id),
  }),
}));

/** Tables that describe this server, its logins or what happened on it. */
const STAYS = new Set([
  "api_keys",
  "audit_logs",
  "credential_access",
  "credential_changes",
  "folder_access",
  "frame_registrations",
  "host_access",
  "host_usage",
  "login_history",
  "operation_runs",
  "sessions",
  "shared_credential_secrets",
  "shared_folder_auth_overrides",
  "shared_host_auth_overrides",
  "shared_host_secrets",
  "ssh_credential_usage",
  "sync_conflicts",
  "sync_link",
  "sync_records",
  "trash_items",
  "trusted_devices",
  "user_external_identities",
  "user_open_tabs",
  "user_pictures",
  "user_roles",
  "user_second_factors",
  "p_alerts_followups",
  "p_proxmox_stats_preferences",
  "p_session_sharing_room_members",
  "p_session_sharing_rooms",
  "p_snippets_snippet_access",
  "p_step_ca_certs",
  "p_alerts_held",
  "p_file_manager_uploads",
  "p_opkssh_tokens",
  "p_session_recording_access",
  "p_session_recording_notes",
  "p_session_recording_session_recordings",
  "p_session_sharing_share_participants",
  "p_session_sharing_shares",
  "p_sync_devices",
  "p_sync_sites",
  "p_sync_web_accounts",
  "p_totp_enrollments",
  "p_vault_certs",
  "p_vault_tokens",
  "p_webauthn_credentials",
  "p_webauthn_factors",
  // Left over from 26.12, moved into other tables at boot.
  "p_cloud_providers_accounts",
  "p_operations_center_baselines",
  "p_operations_center_batches",
  "p_workspaces_workspaces",
]);

/** Referenced tables, and the column a row is recognised by. */
const NAMED = {
  host: ["ssh_data", "name"],
  credential: ["ssh_credentials", "name"],
  snippet: ["p_snippets_snippets", "name"],
  channel: ["p_alerts_channels", "name"],
  tile: ["p_homepage_homepage_items", "title"],
  vault: ["p_vault_profiles", "name"],
} as const;

type Kind = keyof typeof NAMED;

/** Every travelling table: its owner column and the columns that name a row. */
const TRAVELS: Record<string, Record<string, Kind>> = {
  ssh_data: { credential_id: "credential", parent_host_id: "host" },
  ssh_credentials: {},
  host_protocol_auth: { host_id: "host", credentialId: "credential" },
  host_defaults: {},
  host_sources: { credential_id: "credential" },
  host_templates: {},
  ssh_folders: {},
  smart_folders: {},
  user_preferences: {},
  ui_preferences: {},
  host_sidebar_preferences: {},
  credential_sidebar_preferences: {},
  p_alerts_channels: {},
  p_alerts_dismissed: {},
  p_alerts_items: {},
  p_alerts_maintenance: { host_id: "host" },
  p_alerts_rules: { escalate_channel_id: "channel" },
  p_docker_git_stacks: { host_id: "host", credential_id: "credential" },
  p_file_manager_pinned: { host_id: "host" },
  p_file_manager_recent: { host_id: "host" },
  p_file_manager_shortcuts: { host_id: "host" },
  p_file_manager_transfer_recent: {
    source_host_id: "host",
    dest_host_id: "host",
  },
  p_homepage_dashboard_service_links: {},
  p_homepage_homepage_items: { folder_id: "tile" },
  p_homepage_homepage_layouts: {},
  p_homepage_recent_activity: { host_id: "host" },
  p_host_metrics_host_health_checks: { host_id: "host" },
  p_host_metrics_host_health_history: { host_id: "host" },
  p_host_metrics_host_metrics_preferences: { host_id: "host" },
  p_host_metrics_layout_templates: {},
  p_saved_workspaces_workspaces: {},
  p_secret_sources_sources: {},
  p_snippets_schedules: { snippet_id: "snippet" },
  p_snippets_secrets: {},
  p_snippets_snippet_folders: {},
  p_snippets_snippets: {},
  p_snippets_versions: { snippet_id: "snippet" },
  p_ssh_terminal_command_history: { host_id: "host" },
  p_tunnels_gateways: { private_host_id: "host", public_host_id: "host" },
  p_tunnels_presets: {},
  p_tunnels_ssh: { host_id: "host" },
  p_vault_profiles: {},
};

/** Given out anew, or about this server only. */
const IGNORED = new Set([
  "id",
  "user_id",
  "owner_id",
  "created_at",
  "updated_at",
  "sync_id",
  "local_only",
  "shared_source",
  "host_key_trusted_by",
  // A column 2.x left behind; the login holds it now.
  "domain",
  // Travels merged into the login's fields.
  "secret_fields",
  "secret_reminder_sent_at",
  "last_sync_at",
  "last_status",
  "last_error",
  "fail_count",
  "updated_by",
  "scope_key",
  "folder_id_defaults",
]);

let world: World;
let file: string;
let before: Record<string, string[]>;

type Row = Record<string, unknown>;

function owned(table: string, userId: string): Row[] {
  return world.rows(`SELECT * FROM "${table}" WHERE user_id = ?`, userId);
}

function names(userId: string): Record<Kind, Map<unknown, string>> {
  return Object.fromEntries(
    Object.entries(NAMED).map(([kind, [table, column]]) => [
      kind,
      new Map(owned(table, userId).map((row) => [row.id, String(row[column])])),
    ]),
  ) as Record<Kind, Map<unknown, string>>;
}

/** Swaps the ids inside JSON for names, so two copies can be compared. */
function describeJson(
  value: unknown,
  named: ReturnType<typeof names>,
  syncNames: Map<unknown, string>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => describeJson(entry, named, syncNames));
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Row).map(([key, entry]) => {
      if (/^(hostId|sourceHostId)$/.test(key)) {
        return [key, named.host.get(entry) ?? `lost ${String(entry)}`];
      }
      if (key === "credentialId") {
        return [key, named.credential.get(entry) ?? `lost ${String(entry)}`];
      }
      if (key === "hostIds") {
        return [key, (entry as unknown[]).map((id) => named.host.get(id))];
      }
      // Dashboard layouts key their cards by host id.
      if (key === "hosts" && entry && !Array.isArray(entry)) {
        const layouts = Object.entries(entry as Row).map(([id, layout]) => [
          named.host.get(Number(id)) ?? `lost ${id}`,
          layout,
        ]);
        return [key, Object.fromEntries(layouts)];
      }
      if (key === "itemId") return [key, named.tile.get(entry)];
      if (/hostSyncId$/i.test(key)) return [key, syncNames.get(entry)];
      return [key, describeJson(entry, named, syncNames)];
    }),
  );
}

async function decrypted(table: string, userId: string): Promise<Row[]> {
  const repositories =
    await import("../../../database/repositories/factory.js");
  const { unsealForPlugin } = await import("../../../plugins/plugin-seal.js");
  const rows = owned(table, userId);
  if (table === "ssh_data" || table === "ssh_credentials") {
    const open =
      table === "ssh_data"
        ? await repositories
            .createCurrentHostRepository()
            .listDecryptedByUserId(userId)
        : await repositories
            .createCurrentCredentialRepository()
            .listDecryptedByUserId(userId);
    const byId = new Map(open.map((row) => [row.id, row as unknown as Row]));
    return rows.map((row) =>
      Object.fromEntries(
        Object.keys(row).map((column) => {
          const field = column.replace(/_([a-z0-9])/g, (_, c: string) =>
            c.toUpperCase(),
          );
          const value = byId.get(row.id as number)?.[field];
          return [column, typeof value === "string" ? value : row[column]];
        }),
      ),
    );
  }
  if (table === "host_protocol_auth") {
    const { listProtocolLoginsForHosts } =
      await import("../../../hosts/protocol-auth/logins.js");
    const { toPortableLogins } =
      await import("../../../hosts/protocol-auth/protocol-auth.js");
    const logins = await listProtocolLoginsForHosts(
      rows.map((row) => row.host_id as number),
      userId,
    );
    return rows.map((row) => ({
      host_id: row.host_id,
      protocol: row.protocol,
      ...toPortableLogins(logins.get(row.host_id as number) ?? [])[
        String(row.protocol)
      ],
    }));
  }
  if (table === "host_sources") {
    const repository = repositories.createCurrentHostSourceRepository();
    const sources = await repository.listByUser(userId);
    const hostNames = names(userId).host;
    const links = await repository.listLinks(sources.map(({ id }) => id));
    return rows.map((row) => {
      const source = sources.find(({ id }) => id === row.id)!;
      return {
        ...row,
        secrets: JSON.stringify(repository.openSecrets(source)),
        links: links
          .filter((link) => link.sourceId === row.id)
          .map((link) => ({
            machine: link.machineId,
            host: hostNames.get(link.hostId),
            written: link.written?.replace(
              /host:(\d+)/,
              (_, id: string) => `host:${hostNames.get(Number(id))}`,
            ),
          })),
      };
    });
  }
  return Promise.all(
    rows.map(async (row) =>
      Object.fromEntries(
        await Promise.all(
          Object.entries(row).map(async ([column, value]) => {
            if (typeof value !== "string" || !value.startsWith("psenc:")) {
              return [column, value];
            }
            return [column, await unsealForPlugin(value.split(":")[2], value)];
          }),
        ),
      ),
    ),
  );
}

async function portrait(userId: string): Promise<Record<string, string[]>> {
  const named = names(userId);
  const syncNames = new Map(
    owned("ssh_data", userId).map((row) => [row.sync_id, String(row.name)]),
  );
  const result: Record<string, string[]> = {};
  for (const [table, references] of Object.entries(TRAVELS)) {
    const rows = await decrypted(table, userId);
    result[table] = rows
      .map((row) => {
        const out: Row = {};
        for (const [column, value] of Object.entries(row).sort()) {
          if (IGNORED.has(column) || column === "folder_id_unused") continue;
          const kind = references[column];
          if (kind && value !== null) {
            out[column] = named[kind].get(value) ?? `lost ${String(value)}`;
            continue;
          }
          if (column === "channel_ids" || column === "source_host_ids") {
            const map = column === "channel_ids" ? named.channel : named.host;
            out[column] = (JSON.parse(String(value)) as number[]).map(
              (id) => map.get(id) ?? `lost ${id}`,
            );
            continue;
          }
          if (column === "startupSnippetId") continue;
          if (column === "default_overrides") {
            // A namespace with no key of its own says the same as none.
            out[column] = Object.entries(
              JSON.parse(String(value ?? "{}")) as Record<string, string[]>,
            ).filter(([, keys]) => keys.length > 0);
            continue;
          }
          if (typeof value === "string" && /^[[{]/.test(value)) {
            out[column] = describeJson(JSON.parse(value), named, syncNames);
            continue;
          }
          out[column] = value;
        }
        return JSON.stringify(out);
      })
      .sort();
  }
  const settings = world.rows(
    "SELECT * FROM plugin_settings WHERE (scope = 'user' AND scope_id = ?) OR scope = 'host'",
    userId,
  );
  result.plugin_settings = settings
    .flatMap((row) => {
      const hostName = named.host.get(Number(row.scope_id));
      if (row.scope === "host" && !hostName) return [];
      let value = JSON.parse(String(row.value)) as unknown;
      if (row.key === "startupSnippetId") value = named.snippet.get(value);
      if (row.key === "profileId") value = named.vault.get(value);
      return [
        JSON.stringify([row.plugin_id, row.scope, hostName, row.key, value]),
      ];
    })
    .sort();
  return result;
}

const NOW = "2026-05-04T10:00:00.000Z";

function add(table: string, row: Row): number {
  const columns = Object.keys(row);
  return Number(
    world.sqlite
      .prepare(
        `INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(",")}) VALUES (${columns.map(() => "?").join(",")})`,
      )
      .run(
        columns.map((column) => {
          const value = row[column];
          if (typeof value === "boolean") return value ? 1 : 0;
          if (value && typeof value === "object") return JSON.stringify(value);
          return value;
        }),
      ).lastInsertRowid,
  );
}

async function seed(userId: string): Promise<void> {
  const repositories =
    await import("../../../database/repositories/factory.js");
  const { sealForPlugin } = await import("../../../plugins/plugin-seal.js");
  const { readProtocolAuthPayload, writeProtocolAuth } =
    await import("../../../hosts/protocol-auth/protocol-auth.js");
  const hosts = repositories.createCurrentHostRepository();
  const user = { user_id: userId };

  const credential = await repositories
    .createCurrentCredentialRepository()
    .createEncryptedForUser(userId, {
      userId,
      name: "deploy key",
      description: "for the fleet",
      folder: "Ops",
      tags: "prod,linux",
      authType: "key",
      username: "deploy",
      password: "cred-password",
      key: "PRIVATE",
      privateKey: "PRIVATE",
      publicKey: "PUBLIC",
      keyPassword: "cred-phrase",
      keyType: "ssh-ed25519",
      detectedKeyType: "ssh-ed25519",
      certPublicKey: "CERT",
      secretChangedAt: NOW,
      secretReminder: JSON.stringify({ days: 90 }),
      usageCount: 4,
      lastUsed: NOW,
      pin: true,
      sortOrder: 3,
    });

  const host = (values: Row) =>
    hosts.createEncryptedForUser(userId, {
      userId,
      connectionType: "ssh",
      authType: "password",
      username: "root",
      ...values,
    });
  // What a host saved in the app holds when nothing was chosen.
  const jump = await host({
    name: "bastion",
    ip: "10.1.0.1",
    port: 22,
    forceKeyboardInteractive: "false",
    overrideCredentialUsername: false,
    useSocks5: false,
    // Equal to the built in default, and still the host's own.
    defaultOverrides: JSON.stringify({
      core: ["auth", "statusCheckEnabled", "username"],
    }),
    sshOptions: JSON.stringify({
      keepaliveInterval: 60,
      keepaliveCountMax: 5,
      allowLegacyAlgorithms: true,
      agentForwarding: false,
      environmentVariables: [],
    }),
  });
  const web = await host({
    name: "web",
    ip: "10.1.0.2",
    port: 2201,
    folder: "Ops / Web",
    tags: "prod",
    pin: true,
    sortOrder: 2,
    authType: "credential",
    credentialId: credential.id,
    overrideCredentialUsername: true,
    forceKeyboardInteractive: "true",
    password: "host-password",
    key: "HOSTKEY",
    keyPassword: "host-phrase",
    keyType: "ssh-rsa",
    sudoPassword: "sudo-password",
    jumpHosts: JSON.stringify([{ hostId: jump.id }]),
    parentHostId: jump.id,
    statusCheckEnabled: false,
    statusCheckInterval: 45,
    sshOptions: JSON.stringify({
      keepaliveInterval: 30,
      keepaliveCountMax: 3,
      allowLegacyAlgorithms: false,
      agentForwarding: true,
      agentAsk: false,
      environmentVariables: [{ key: "LANG", value: "C" }],
    }),
    notes: "Reboot on Sunday",
    defaultOverrides: JSON.stringify({
      core: [
        "agentForwarding",
        "allowLegacyAlgorithms",
        "auth",
        "careful",
        "environmentVariables",
        "forceKeyboardInteractive",
        "jumpHosts",
        "keepaliveCountMax",
        "keepaliveInterval",
        "portKnockSequence",
        "socks5",
        "sshPort",
        "statusCheckEnabled",
        "statusCheckInterval",
        "username",
      ],
      snippets: ["startupSnippetId"],
      vault: ["profileId"],
    }),
    customFields: JSON.stringify([{ name: "Rack", value: "A1" }]),
    careful: true,
    color: "#3574f0",
    icon: "server",
    enableSsh: true,
    sshPort: 2201,
    useSocks5: true,
    socks5Host: "proxy.lan",
    socks5Port: 1080,
    socks5Username: "proxyuser",
    socks5Password: "proxy-password",
    socks5ProxyChain: JSON.stringify([{ host: "p2", port: 1080, type: 5 }]),
    portKnockSequence: JSON.stringify([{ port: 7000 }]),
    shareSshAuth: true,
    connectionOrigin: "local",
    hostKeyFingerprint: "aa:bb",
    hostKeyType: "ssh-ed25519",
    hostKeyAlgorithm: "sha256",
    hostKeyFirstSeen: NOW,
    hostKeyLastVerified: NOW,
    hostKeyChangedCount: 1,
    hostKeyChangedAt: NOW,
  });
  const hostId = Number(web.id);
  await writeProtocolAuth(
    userId,
    hostId,
    readProtocolAuthPayload({
      protocolAuth: {
        rdp: {
          authType: "password",
          username: "admin",
          password: "rdp-password",
          fields: { domain: "CORP" },
        },
        vnc: {
          authType: "credential",
          credentialId: Number(credential.id),
          fields: {},
        },
      },
    })!,
    { isOwner: true },
  );

  add("ssh_folders", {
    ...user,
    name: "Ops",
    color: "#ff0000",
    icon: "folder",
    sort_order: 5,
  });
  add("smart_folders", {
    ...user,
    name: "Production",
    rules: { match: "all", rules: [{ field: "tag", values: ["prod"] }] },
    sync_id: `smart-${userId}`,
  });
  add("host_templates", {
    ...user,
    name: "Web server",
    setup: {
      authType: "credential",
      credentialId: Number(credential.id),
      jumpHosts: [{ hostId: Number(jump.id) }],
    },
    sync_id: `template-${userId}`,
  });
  const defaults = {
    level: "user",
    scope_key: `u:${userId}`,
    user_id: userId,
    folder_id: null,
    updated_by: userId,
  };
  add("host_defaults", {
    ...defaults,
    namespace: "core",
    key: "auth",
    value: JSON.stringify({
      authType: "credential",
      credentialId: Number(credential.id),
      overrideCredentialUsername: false,
      agentSocketPath: null,
      agentIdentity: null,
    }),
  });
  // The bastion holds this value and only inherits it.
  add("host_defaults", {
    ...defaults,
    namespace: "core",
    key: "keepaliveCountMax",
    value: "5",
  });
  add("host_defaults", {
    ...defaults,
    namespace: "core",
    key: "jumpHosts",
    value: JSON.stringify([{ hostId: Number(jump.id) }]),
  });

  const sources = repositories.createCurrentHostSourceRepository();
  const source = await sources.create({
    userId,
    type: "proxmox",
    name: "lab cluster",
    config: JSON.stringify({ url: "https://pve.lan:8006" }),
    secrets: JSON.stringify({ tokenSecret: "source-token" }),
    authType: "credential",
    credentialId: Number(credential.id),
    username: "root",
    folder: "Lab",
    placement: "parent",
    keepInSync: true,
    intervalMinutes: 60,
    onGone: "tag",
    scope: "cluster-a",
  });
  await sources.saveLink(source.id, "qemu/100", {
    hostId,
    written: JSON.stringify({ tags: [], place: `host:${jump.id}` }),
  });

  const snippet = add("p_snippets_snippets", {
    ...user,
    name: "restart",
    content: "systemctl restart nginx",
    description: "Restarts it",
    folder: "Web",
    order: 2,
    host_filter: "tag:prod",
    is_note: false,
  });
  add("p_snippets_snippet_folders", {
    ...user,
    name: "Web",
    color: "#00ff00",
    icon: "globe",
  });
  add("p_snippets_secrets", {
    ...user,
    name: "TOKEN",
    value: await sealForPlugin("snippets", "snippet-secret"),
    description: "api",
  });
  add("p_snippets_versions", {
    ...user,
    snippet_id: snippet,
    content: "service nginx restart",
    description: "old",
    changed_by: "me",
    created_at: NOW,
  });
  add("p_snippets_schedules", {
    ...user,
    snippet_id: snippet,
    target: { kind: "tag", tag: "prod" },
    repeat_rule: { every: "day", at: "03:00" },
    zone: "America/Chicago",
    input_values: await sealForPlugin("snippets", '["a"]'),
    time_limit: 60,
    enabled: true,
    pinned_content: "uptime",
    pinned_name: "restart",
    last_state: "ok",
    last_error: "none",
  });

  const channel = (name: string) => async () =>
    add("p_alerts_channels", {
      ...user,
      name,
      type: "webhook",
      config: await sealForPlugin(
        "alerts",
        JSON.stringify({ url: "https://hooks.example.com/abc" }),
      ),
      enabled: true,
      quiet: { from: "22:00" },
      summary: { time: "08:00" },
      last_summary_at: NOW,
    });
  const first = await channel("team")();
  const second = await channel("on call")();
  add("p_alerts_rules", {
    ...user,
    name: "down",
    pattern: "host.*",
    min_severity: "warning",
    channel_ids: [first, second],
    enabled: true,
    repeat_minutes: 10,
    repeat_count: 3,
    escalate_channel_id: second,
  });
  add("p_alerts_items", {
    ...user,
    source: "host-status",
    category: "offline",
    severity: "warning",
    title: "web is offline",
    body: "no answer",
    link: "/hosts",
    context: { host: "web" },
    dedupe_key: "web-offline",
    deliveries: [],
    read_at: NOW,
    muted: false,
    problem_key: "web",
    resolved: true,
  });
  add("p_alerts_dismissed", {
    ...user,
    alert_id: "release-27",
    dismissed_at: NOW,
  });
  add("p_alerts_maintenance", {
    ...user,
    host_id: hostId,
    folder: "Ops",
    reason: "patching",
    starts_at: NOW,
    ends_at: NOW,
    days: [1],
    from_time: "01:00",
    to_time: "02:00",
    zone: "UTC",
  });

  add("p_file_manager_recent", {
    ...user,
    host_id: hostId,
    name: "nginx.conf",
    path: "/etc/nginx/nginx.conf",
    last_opened: NOW,
  });
  add("p_file_manager_pinned", {
    ...user,
    host_id: hostId,
    name: "logs",
    path: "/var/log",
  });
  add("p_file_manager_shortcuts", {
    ...user,
    host_id: hostId,
    name: "www",
    path: "/var/www",
  });
  add("p_file_manager_transfer_recent", {
    ...user,
    source_host_id: hostId,
    dest_host_id: Number(jump.id),
    dest_path: "/tmp",
    dest_path_label: "tmp",
  });

  const folderTile = add("p_homepage_homepage_items", {
    ...user,
    type_id: "folder",
    title: "Servers",
    config: {},
  });
  const tile = add("p_homepage_homepage_items", {
    ...user,
    type_id: "host_grid",
    title: "Grid",
    config: { hostIds: [hostId, Number(jump.id)], hostId },
    folder_id: folderTile,
  });
  add("p_homepage_homepage_layouts", {
    ...user,
    layout: { entries: [{ itemId: tile, x: 1, y: 2 }] },
  });
  add("p_homepage_dashboard_service_links", {
    ...user,
    label: "Grafana",
    url: "https://grafana.lan",
    order: 1,
  });
  add("p_homepage_recent_activity", {
    ...user,
    type: "terminal",
    host_id: hostId,
    host_name: "web",
  });

  add("p_host_metrics_host_metrics_preferences", {
    ...user,
    host_id: hostId,
    layout: { widgets: ["cpu"] },
  });
  add("p_host_metrics_host_health_checks", {
    ...user,
    host_id: hostId,
    checks: [{ id: "http", port: 80 }],
    interval_seconds: 30,
  });
  add("p_host_metrics_host_health_history", {
    ...user,
    host_id: hostId,
    check_id: "http",
    ts: NOW,
    ok: true,
    latency_ms: 12,
    detail: "200",
  });
  add("p_host_metrics_layout_templates", {
    ...user,
    name: "small",
    layout: { widgets: ["ram"] },
  });

  const vault = add("p_vault_profiles", {
    ...user,
    name: "prod vault",
    description: "signs",
    folder: "Ops",
    tags: "prod",
    provider: "vault",
    vault_addr: "https://vault.lan",
    vault_namespace: "ns",
    oidc_mount: "oidc",
    oidc_role: "dev",
    ssh_mount: "ssh",
    ssh_role: "ops",
    valid_principals: "root",
    key_type: "ssh-ed25519",
    shared: false,
    created_at: NOW,
    updated_at: NOW,
    fingerprint: "ff",
    provisioner: "p",
    require_username_principal: true,
  });
  add("p_secret_sources_sources", {
    id: "source-1",
    ...user,
    name: "vaultwarden",
    kind: "bitwarden",
    base_url: "https://bw.lan",
    shared: false,
  });
  add("p_docker_git_stacks", {
    ...user,
    host_id: hostId,
    stack: "web",
    url: "https://git.lan/web.git",
    branch: "main",
    compose_path: "compose.yaml",
    credential_id: Number(credential.id),
    mode: "manual",
    commit_id: "abc123",
    remote_commit: "def456",
    check_updates: true,
    checked_at: NOW,
    files: ["compose.yaml"],
  });

  const syncId = String(
    world.rows("SELECT sync_id FROM ssh_data WHERE id = ?", hostId)[0].sync_id,
  );
  add("p_saved_workspaces_workspaces", {
    ...user,
    name: "morning",
    payload: {
      version: 2,
      tabs: [{ slotId: "a", type: "terminal", hostSyncId: syncId }],
      activeSlotId: "a",
    },
    sort_order: 1,
  });
  add("p_ssh_terminal_command_history", {
    ...user,
    host_id: hostId,
    command: "df -h",
  });
  add("p_tunnels_presets", {
    ...user,
    name: "db",
    config: [{ sourceHostId: hostId, sourcePort: 5432, endpointPort: 5432 }],
    platform: "linux",
    computer_name: "desk",
  });
  add("p_tunnels_ssh", {
    ...user,
    host_id: hostId,
    connections: [{ sourcePort: 8080, endpointPort: 80 }],
  });
  add("p_tunnels_gateways", {
    ...user,
    name: "home",
    private_host_id: Number(jump.id),
    public_host_id: hostId,
    endpoint: "home.example.com",
    listen_port: 51820,
    public_key: "PUB",
    private_key: "PRIV",
    peer_public_key: "PEERPUB",
    peer_private_key: "PEERPRIV",
    scan_enabled: true,
    scan_interval: 60,
    auto_enable: true,
    scan_guests: true,
    source_host_ids: [hostId],
    ignored_ports: [22],
  });

  const setting = (
    pluginId: string,
    scope: string,
    scopeId: string,
    key: string,
    value: unknown,
  ) =>
    add("plugin_settings", {
      plugin_id: pluginId,
      scope,
      scope_id: scopeId,
      key,
      value: JSON.stringify(value),
      encrypted: false,
    });
  setting("snippets", "host", String(hostId), "startupSnippetId", snippet);
  setting("vault", "host", String(hostId), "profileId", vault);
  setting("snippets", "user", userId, "foldersCollapsed", false);

  add("user_preferences", {
    user_id: userId,
    reopen_tabs_on_login: true,
    theme: "dark",
    font_size: "15",
    accent_color: "#3574f0",
    language: "de",
    storage_mode: "server",
    command_palette_enabled: false,
    show_host_tags: true,
    host_tray_on_click: true,
    pin_app_rail: true,
    expand_app_rail_on_hover: true,
    show_pin_app_rail_button: true,
    folders_collapsed: true,
    disable_update_check: true,
    confirm_tab_close: true,
    hidden_rail_tabs: "[]",
    compact_host_view: true,
    status_color_scheme: "default",
    custom_keybindings: JSON.stringify([
      {
        key: "F5",
        action: { type: "runSnippet", snippetId: String(snippet) },
      },
    ]),
    layout_id: "classic",
    theme_id: "one-dark",
    ui_font: "Inter",
    date_format: JSON.stringify({ clock: "24" }),
  });
  add("ui_preferences", {
    user_id: userId,
    data: {
      preset: "custom",
      overview: { hosts: { [hostId]: ["notes|0|0|2|2"] } },
    },
  });
  add("host_sidebar_preferences", {
    user_id: userId,
    data: { groupKey: "tag" },
  });
  add("credential_sidebar_preferences", {
    user_id: userId,
    data: { sortKey: "name" },
  });
}

/** Removes what an account owns, as if the export went to another server. */
function wipe(userId: string): void {
  world.sqlite.pragma("foreign_keys = OFF");
  const hostIds = owned("ssh_data", userId).map((row) => String(row.id));
  for (const id of hostIds) {
    world.sqlite
      .prepare(
        "DELETE FROM plugin_settings WHERE scope = 'host' AND scope_id = ?",
      )
      .run(id);
  }
  world.sqlite
    .prepare("DELETE FROM plugin_settings WHERE scope_id = ?")
    .run(userId);
  world.sqlite
    .prepare(
      "DELETE FROM host_source_links WHERE source_id IN (SELECT id FROM host_sources WHERE user_id = ?)",
    )
    .run(userId);
  for (const table of Object.keys(TRAVELS)) {
    world.sqlite
      .prepare(`DELETE FROM "${table}" WHERE user_id = ?`)
      .run(userId);
  }
  world.sqlite.pragma("foreign_keys = ON");
}

beforeAll(async () => {
  world = await openWorld();
  const { migrateFromSource, registerTable } =
    await import("../../../plugins/data.js");
  const { migrationsFromSource } =
    await import("../../../plugins/migrations.js");
  const { BUILT_IN_FEATURES } = await import("../../../features/list.js");
  for (const { manifest, migrations } of BUILT_IN_FEATURES) {
    manifests.push({ state: "active", manifest });
    world.sqlite
      .prepare(
        "INSERT INTO plugins (id, name, version, manifest_json) VALUES (?, ?, '1', '{}') ON CONFLICT (id) DO NOTHING",
      )
      .run(manifest.id, manifest.id);
    await migrateFromSource(
      manifest.id,
      migrationsFromSource(migrations?.sqlite ?? []),
      { dialect: "sqlite" },
    );
    const tables = new URL(
      `../../../features/${manifest.id}/tables.ts`,
      import.meta.url,
    );
    if (!fs.existsSync(tables)) continue;
    const module = await import(`../../../features/${manifest.id}/tables.ts`);
    for (const table of Object.values(module)) {
      if ((table as { columns?: unknown }).columns) {
        registerTable(manifest.id, table as never);
      }
    }
  }

  const { setHostProtocolSource } =
    await import("../../../hosts/protocol-auth/registry.js");
  setHostProtocolSource(() =>
    BUILT_IN_FEATURES.flatMap(({ manifest }) =>
      (manifest.contributes?.protocols ?? []).map((protocol) => ({
        ...protocol,
        pluginId: manifest.id,
        pluginName: manifest.name,
      })),
    ),
  );

  wipe(TEST_USER);
  wipe(ALICE);
  await seed(TEST_USER);
  before = await portrait(TEST_USER);

  file = path.join(os.tmpdir(), `termix-round-trip-${process.pid}.db`);
  const { writeExportDatabase } =
    await import("../../../database/export-database.js");
  await writeExportDatabase(file, {
    id: TEST_USER,
    username: "from",
    isAdmin: false,
  });
}, 120_000);

afterAll(() => {
  if (file) fs.rmSync(file, { force: true });
  world?.close();
});

it("says for every table with a user column whether it travels", () => {
  const tables = world
    .rows(
      "SELECT DISTINCT m.name FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name IN ('user_id', 'owner_id', 'owner_user_id')",
    )
    .map((row) => String(row.name));
  expect(tables.filter((name) => !TRAVELS[name] && !STAYS.has(name))).toEqual(
    [],
  );
});

it("fills in every column of what travels", () => {
  const empty: string[] = [];
  for (const table of Object.keys(TRAVELS)) {
    const columns = world
      .rows("SELECT name FROM pragma_table_info(?)", table)
      .map((row) => String(row.name))
      .filter((column) => !IGNORED.has(column) && column !== "folder_id");
    const rows = owned(table, TEST_USER);
    for (const column of columns) {
      if (rows.every((row) => row[column] === null)) {
        empty.push(`${table}.${column}`);
      }
    }
  }
  expect(empty).toEqual([]);
});

it("brings everything into another account, and only once", async () => {
  const { importDatabase } =
    await import("../../../database/import-database.js");
  wipe(TEST_USER);

  const source = new Database(file, { readonly: true });
  try {
    const first = await importDatabase(source, {
      id: ALICE,
      isAdmin: false,
    });
    expect(first.errors).toEqual([]);
    const after = await portrait(ALICE);
    for (const table of Object.keys(before)) {
      expect({ table, rows: after[table] }).toEqual({
        table,
        rows: before[table],
      });
    }

    const second = await importDatabase(source, {
      id: ALICE,
      isAdmin: false,
    });
    expect(second.errors).toEqual([]);
    expect(await portrait(ALICE)).toEqual(after);

    // What runs after a restart must not hand anything back to the defaults.
    const { recompute } = await import("../../../hosts/defaults/recompute.js");
    await recompute({ all: true });
    expect(await portrait(ALICE)).toEqual(after);
  } finally {
    source.close();
  }
}, 120_000);
