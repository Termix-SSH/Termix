/**
 * A 26.12 server that ran the Session Recording plugin: its recordings still
 * list and play, its settings still apply, and nothing is lost on the way.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { core } from "./fake-core.js";

vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../database/repositories/factory.js", () =>
  import("./fake-core.js").then((m) => m.repositoryFactory),
);
vi.mock("../../../audit/audit-logger.js", () =>
  import("./fake-core.js").then((m) => m.auditLogger),
);

const { manifest } =
  await import("../../../features/session-recording/manifest.js");
const { migrations } =
  await import("../../../features/session-recording/migrations.js");
const feature = await import("../../../features/session-recording/index.js");
const { recordingPolicy } =
  await import("../../../features/session-recording/policy.js");
const { checksum } = await import("../../../plugins/migrations.js");
const { splitStatements } = await import("../../../plugins/sdk/ddl.js");
const { sealForPlugin } = await import("../../../plugins/plugin-seal.js");

let server: FeatureServer;
beforeEach(() => core.setUp());
afterEach(async () => {
  await server.close();
  core.tearDown();
});

const CAST = '{"version":2,"width":80,"height":24}\n[0,"o","$ ls\\r\\n"]\n';
const GUAC = "4.sync,1.1;4.sync,2.50;";

/** The plugin wrote one frame per flush. */
function pluginFile(relative: string, writes: string[], key?: Buffer): string {
  const file = path.join(core.folder, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const frames = writes.map((text) => {
    if (!key) return Buffer.from(text);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([cipher.update(text), cipher.final()]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(28 + body.length);
    return Buffer.concat([length, iv, cipher.getAuthTag(), body]);
  });
  fs.writeFileSync(
    file,
    Buffer.concat([Buffer.from(key ? "TMXREC1\n" : ""), ...frames]),
  );
  return file;
}

async function upgrade(options: { pluginWasOff?: boolean } = {}) {
  const key = crypto.randomBytes(32);
  const wrapped = await sealForPlugin(
    "session-recording",
    key.toString("base64"),
  );
  const cast = pluginFile(
    "session_logs/user-1/a.cast",
    [CAST.slice(0, 20), CAST.slice(20)],
    key,
  );
  const guac = pluginFile("session_recordings/user-1/b", [GUAC]);
  const log = pluginFile("session_logs/user-1/c.log", ["old text log\n"]);
  const startedAt = new Date(Date.now() - 86_400_000).toISOString();

  server = await startFeature({
    manifest,
    migrations,
    load: async () => feature,
    permissions: ["view", "audit"],
    pluginWasOff: options.pluginWasOff,
    before: (sqlite) => {
      sqlite.exec("ALTER TABLE ssh_data ADD COLUMN ip TEXT");
      sqlite.exec(
        "INSERT INTO ssh_data (id, name, ip) VALUES (1, 'web-1', '10.0.0.1'), (2, NULL, '10.0.0.2')",
      );
      for (const migration of migrations.sqlite.slice(0, 2)) {
        for (const statement of splitStatements(migration.sql)) {
          sqlite.exec(statement);
        }
        sqlite
          .prepare(
            "INSERT INTO plugin_migrations (plugin_id, migration_id, checksum) VALUES ('session-recording', ?, ?)",
          )
          .run(migration.id, checksum(migration.sql));
      }
      const add = sqlite.prepare(
        `INSERT INTO p_session_recording_session_recordings
          (id, host_id, user_id, username, started_at, ended_at, duration, recording_path, protocol, format, wrapped_key, sha256, hold, flags)
         VALUES (?, ?, 'user-1', 'anna', ?, ?, 60, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const hash = crypto.createHash("sha256").update(CAST).digest("hex");
      add.run(
        11,
        1,
        startedAt,
        startedAt,
        cast,
        "ssh",
        "asciicast",
        wrapped,
        hash,
        1,
        '[{"rule":"rm"}]',
      );
      add.run(
        12,
        2,
        startedAt,
        startedAt,
        guac,
        "rdp",
        "guacamole",
        null,
        null,
        0,
        null,
      );
      add.run(
        13,
        1,
        startedAt,
        startedAt,
        log,
        "ssh",
        "text",
        null,
        null,
        0,
        null,
      );
      // The server stopped while this one was being made.
      add.run(
        14,
        1,
        startedAt,
        null,
        guac,
        "vnc",
        "guacamole",
        null,
        null,
        0,
        null,
      );
      sqlite.exec(
        "INSERT INTO p_session_recording_rules (name, pattern) VALUES ('no rm', 'rm -rf')",
      );
      sqlite.exec(
        "INSERT INTO p_session_recording_access (recording_id, username, action) VALUES (11, 'boss', 'viewed')",
      );
    },
  });
}

const content = async (id: number) =>
  (
    await fetch(`${server.url}/${id}/content`, {
      headers: { "x-test-user": "user-1" },
    })
  ).text();

describe("an upgrade from 26.12", () => {
  it("lists and plays every recording", async () => {
    await upgrade();
    expect(server.applied).toEqual([
      "0003_keep_without_host",
      "0004_notes",
      "0005_started_index",
    ]);
    const { body } = await server.request("GET", "/");
    expect(body.logs).toHaveLength(4);
    const byId = Object.fromEntries(
      body.logs.map((log: { id: number }) => [log.id, log]),
    );
    expect(byId[11]).toMatchObject({
      hostId: 1,
      target: "web-1",
      username: "anna",
      hold: true,
      encrypted: true,
      flags: [{ rule: "rm" }],
      duration: 60,
    });
    expect(byId[12]).toMatchObject({ target: "10.0.0.2", protocol: "rdp" });
    expect(byId[12].sizeBytes).toBe(GUAC.length);

    expect(await content(11)).toBe(CAST);
    expect(await content(12)).toBe(GUAC);
    expect(await content(13)).toBe("old text log\n");
    expect((await server.request("POST", "/11/verify")).body.status).toBe("ok");
    expect((await server.request("POST", "/12/verify")).body.status).toBe(
      "unknown",
    );
  });

  it("keeps the history and the command rules, which no longer run", async () => {
    await upgrade();
    const { body } = await server.request("GET", "/11/access");
    expect(body.access).toEqual([
      expect.objectContaining({ username: "boss", action: "viewed" }),
    ]);
    expect(
      server.sqlite
        .prepare("SELECT name, pattern FROM p_session_recording_rules")
        .all(),
    ).toEqual([{ name: "no rm", pattern: "rm -rf" }]);
    expect((await server.request("GET", "/rules")).status).toBe(400);
  });

  it("takes notes on a recording made by the plugin, and leaves it as it was", async () => {
    await upgrade();
    const added = await server.request("POST", "/11/notes", {
      body: { at: 1000, text: "here" },
    });
    expect(added.status).toBe(200);
    expect((await server.request("GET", "/11/notes")).body.notes).toEqual([
      {
        id: added.body.note.id,
        at: 1000,
        username: "user-1",
        text: "here",
        mine: true,
      },
    ]);
    expect((await server.request("GET", "/12/notes")).body.notes).toEqual([]);
    expect((await server.request("POST", "/11/verify")).body.status).toBe("ok");
    expect(await content(11)).toBe(CAST);
  });

  it("closes a recording that was cut off by the update", async () => {
    await upgrade();
    const { body } = await server.request("GET", "/14");
    expect(body.log.endedAt).not.toBeNull();
    expect(body.log.cutShort).toBe("stopped");
  });

  it("keeps recording required, and typed keys as they were saved", async () => {
    core.admin("forceRecording", "all");
    core.host(1, "recordTypedKeys", true);
    await upgrade();
    expect(await recordingPolicy(1)).toEqual({
      on: true,
      required: true,
      typedKeys: true,
    });
    expect((await recordingPolicy(2)).required).toBe(true);
    expect((await recordingPolicy(2)).typedKeys).toBe(false);
  });

  it("removes nothing by size, and nothing on hold by age", async () => {
    core.admin("retentionDays", 1);
    await upgrade();
    await vi.waitFor(async () => {
      const { body } = await server.request("GET", "/");
      expect(body.logs.map((log: { id: number }) => log.id)).toEqual([11]);
    });
  });
});

it("does not start recording on a server where the plugin was off", async () => {
  core.admin("forceRecording", "all");
  core.host(1, "enableSessionRecording", true);
  core.admin("retentionDays", 90);
  await upgrade({ pluginWasOff: true });
  expect((await recordingPolicy(1)).on).toBe(false);
  expect(core.hasHost(1, "enableSessionRecording")).toBe(false);
  expect((await server.request("GET", "/")).body.logs).toHaveLength(4);
  expect(await server.ctx.pluginWasOff.get()).toBe(false);
});
