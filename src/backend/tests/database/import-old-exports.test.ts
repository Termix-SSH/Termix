/** Data exports of released versions still bring everything they carried. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import express from "express";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ALICE, openWorld, type World } from "../trash/trash-world.js";

const manifests = vi.hoisted(
  () => [] as Array<{ state: string; manifest: { id: string } }>,
);
vi.mock("../../plugins/loaded.js", () => ({
  loadedPlugins: () => ({
    list: () => manifests,
    get: (id: string) => manifests.find((found) => found.manifest.id === id),
  }),
}));

let world: World;
let app: express.Express;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "termix-old-export-"));
const fixtures = path.join(__dirname, "../fixtures");

beforeAll(async () => {
  world = await openWorld();
  const { manifest: tunnels } =
    await import("../../features/tunnels/manifest.js");
  const { manifest: files } =
    await import("../../features/file-manager/manifest.js");
  for (const manifest of [tunnels, files]) {
    manifests.push({ state: "active", manifest });
    world.sqlite
      .prepare(
        "INSERT INTO plugins (id, name, version, manifest_json) VALUES (?, ?, '1', '{}') ON CONFLICT (id) DO NOTHING",
      )
      .run(manifest.id, manifest.id);
  }
  const { manifest: desktop } =
    await import("../../features/remote-desktop/manifest.js");
  const { setHostProtocolSource } =
    await import("../../hosts/protocol-auth/registry.js");
  setHostProtocolSource(() =>
    desktop.contributes.protocols.map((protocol) => ({
      ...protocol,
      pluginId: desktop.id,
      pluginName: desktop.name,
    })),
  );
  const signedIn: express.RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = ALICE;
    next();
  };
  const { registerImportRoute, uploadsDir } =
    await import("../../database/import-routes.js");
  fs.mkdirSync(uploadsDir(), { recursive: true });
  app = express();
  registerImportRoute(app, signedIn);
}, 60_000);

afterAll(() => {
  world?.close();
  fs.rmSync(scratch, { recursive: true, force: true });
});

beforeEach(() => {
  world.sqlite.prepare("DELETE FROM ssh_data WHERE user_id = ?").run(ALICE);
  world.sqlite
    .prepare("DELETE FROM ssh_credentials WHERE user_id = ?")
    .run(ALICE);
});

type Row = Record<string, string | number | null>;

function insert(db: Database.Database, table: string, row: Row) {
  const columns = Object.keys(row);
  db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
  ).run(...Object.values(row));
}

const host: Row = {
  id: 1,
  user_id: "old-user",
  connection_type: "ssh",
  name: "web",
  ip: "10.1.0.1",
  port: 2222,
  username: "deploy",
  folder: "Lab / Rack 1",
  tags: "prod,web",
  pin: 1,
  auth_type: "password",
  password: "host secret",
  sudo_password: "sudo secret",
  jump_hosts: '[{"hostId":2}]',
  status_check_enabled: 0,
  status_check_interval: 90,
  notes: "rack 4",
  use_socks5: 1,
  socks5_host: "proxy.lan",
  socks5_port: 1080,
  socks5_username: "px",
  socks5_password: "proxy secret",
  port_knock_sequence: '[{"port":7000}]',
};

function exportOf(schema: string, extra: Row): string {
  const file = path.join(scratch, `${schema}.sqlite`);
  const db = new Database(file);
  db.exec(fs.readFileSync(path.join(fixtures, schema), "utf8"));
  insert(db, "ssh_credentials", {
    id: 5,
    user_id: "old-user",
    name: "Deploy key",
    description: "the team key",
    folder: "Keys",
    tags: "team",
    auth_type: "key",
    username: "deploy",
    key: "key text",
    public_key: "public text",
    key_password: "phrase",
    key_type: "ssh-ed25519",
  });
  insert(db, "ssh_data", { ...host, ...extra });
  insert(db, "ssh_data", {
    id: 2,
    user_id: "old-user",
    ip: "10.1.0.2",
    port: 22,
    username: "jump",
    name: "bastion",
    auth_type: "credential",
    credential_id: 5,
  });
  insert(db, "plugin_settings", {
    plugin_id: "tunnels",
    host_id: 1,
    key: "enableTunnel",
    value: "true",
  });
  insert(db, "plugin_settings", {
    plugin_id: "file-manager",
    host_id: 1,
    key: "enableFtp",
    value: "true",
  });
  insert(db, "host_protocol_auth", {
    host_id: 1,
    protocol: "rdp",
    auth_type: "direct",
    username: "admin",
    password: "rdp secret",
    fields: '{"domain":"CORP"}',
  });
  db.close();
  return file;
}

describe.each([
  [
    "2.9",
    "export-2.9.sql",
    { terminal_config: '{"agentForwarding":true}', quick_actions: "[]" },
  ],
  [
    "26.10 to 26.12",
    "export-26.sql",
    { ssh_options: '{"agentForwarding":true}' },
  ],
] as [string, string, Row][])("an export from %s", (_, schema, extra) => {
  it("brings hosts, logins, jumps, proxy, settings and protocol logins", async () => {
    const { body } = await request(app)
      .post("/database/import")
      .attach("file", exportOf(schema, extra));
    expect(body.summary).toMatchObject({
      sshHostsImported: 2,
      sshCredentialsImported: 1,
      errors: [],
    });

    const { createCurrentHostRepository, createCurrentCredentialRepository } =
      await import("../../database/repositories/factory.js");
    const hosts =
      await createCurrentHostRepository().listDecryptedByUserId(ALICE);
    const web = hosts.find((h) => h.name === "web")!;
    const bastion = hosts.find((h) => h.name === "bastion")!;
    const [login] =
      await createCurrentCredentialRepository().listDecryptedByUserId(ALICE);

    expect(web).toMatchObject({
      ip: "10.1.0.1",
      port: 2222,
      username: "deploy",
      folder: "Lab / Rack 1",
      tags: "prod,web",
      pin: true,
      authType: "password",
      password: "host secret",
      sudoPassword: "sudo secret",
      statusCheckEnabled: false,
      statusCheckInterval: 90,
      notes: "rack 4",
      useSocks5: true,
      socks5Host: "proxy.lan",
      socks5Port: 1080,
      socks5Username: "px",
      socks5Password: "proxy secret",
      portKnockSequence: '[{"port":7000}]',
    });
    expect(JSON.parse(String(web.jumpHosts))).toEqual([{ hostId: bastion.id }]);
    expect(JSON.parse(String(web.sshOptions))).toMatchObject({
      agentForwarding: true,
    });
    expect(bastion.credentialId).toBe(login.id);
    expect(login).toMatchObject({
      name: "Deploy key",
      description: "the team key",
      folder: "Keys",
      username: "deploy",
      key: "key text",
      publicKey: "public text",
      keyPassword: "phrase",
      keyType: "ssh-ed25519",
    });

    const settings = world.rows(
      "SELECT plugin_id, key, value FROM plugin_settings WHERE scope = 'host' AND scope_id = ?",
      String(web.id),
    );
    const value = (id: string, key: string) =>
      settings.find((row) => row.plugin_id === id && row.key === key)?.value;
    expect(value("tunnels", "enableTunnel")).toBe("true");
    expect(value("file-manager", "enableFtp")).toBe("true");
    const rdp = world.rows(
      "SELECT username, fields FROM host_protocol_auth WHERE host_id = ? AND protocol = 'rdp'",
      web.id,
    );
    expect(rdp).toHaveLength(1);
    expect(String(rdp[0].fields)).toContain("CORP");
  });
});
