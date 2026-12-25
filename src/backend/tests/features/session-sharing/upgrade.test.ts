/**
 * A server that ran the Session Sharing plugin: links people already have go
 * on working, and what the meeting rooms stored stays where it is.
 */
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
vi.mock("../../../plugins/service-registry.js", () =>
  import("./fake-core.js").then((m) => m.serviceRegistry),
);
vi.mock("../../../plugins/settings.js", () =>
  import("./fake-core.js").then((m) => m.pluginSettings),
);

const { manifest } =
  await import("../../../features/session-sharing/manifest.js");
const { migrations } =
  await import("../../../features/session-sharing/migrations.js");
const feature = await import("../../../features/session-sharing/index.js");
const { hashToken } =
  await import("../../../features/session-sharing/secrets.js");
const { checksum } = await import("../../../plugins/migrations.js");
const { splitStatements } = await import("../../../plugins/sdk/ddl.js");

let server: FeatureServer;
beforeEach(() => {
  core.reset();
  core.open("s1");
});
afterEach(() => server.close());

async function upgrade(pluginWasOff = false) {
  server = await startFeature({
    manifest,
    migrations,
    load: async () => feature,
    users: ["owner", "anna"],
    permissions: ["use"],
    pluginWasOff,
    before: (sqlite) => {
      const [first] = migrations.sqlite;
      for (const statement of splitStatements(first.sql)) {
        sqlite.exec(statement);
      }
      sqlite
        .prepare(
          "INSERT INTO plugin_migrations (plugin_id, migration_id, checksum) VALUES ('session-sharing', ?, ?)",
        )
        .run(first.id, checksum(first.sql));
      sqlite.exec("INSERT INTO users (id, username) VALUES ('owner', 'owner')");
      sqlite.exec("INSERT INTO ssh_data (id, name) VALUES (1, 'web-01')");
      const add = sqlite.prepare(
        `INSERT INTO p_session_sharing_shares
          (id, host_id, owner_user_id, protocol, session_id, share_type, link_token, expires_at)
         VALUES (?, 1, 'owner', 'ssh', 's1', ?, ?, ?)`,
      );
      const later = new Date(Date.now() + 3_600_000).toISOString();
      add.run("hashed", "link", hashToken("new-link"), later);
      add.run("plain", "link", "old-link", later);
      add.run("room", "room", "room-link", later);
      sqlite.exec(
        "INSERT INTO p_session_sharing_rooms (id, name, owner_user_id, stage_share_id) VALUES ('r1', 'Ops', 'owner', 'room')",
      );
    },
  });
}

describe("upgrading from the plugin", () => {
  it("keeps links that were already sent, and hashes the old ones", async () => {
    await upgrade();
    expect(server.applied).toEqual(["0002_link_password"]);
    for (const link of ["new-link", "old-link"]) {
      const opened = await server.request("GET", `/resolve/${link}`, {
        user: "",
      });
      expect(opened.body).toMatchObject({ protocol: "ssh" });
    }
    const stored = server.sqlite
      .prepare("SELECT link_token AS token FROM p_session_sharing_shares")
      .all() as { token: string }[];
    expect(stored.every((row) => row.token.startsWith("sha256:"))).toBe(true);
  });

  it("opens no meeting room, and keeps its rows", async () => {
    await upgrade();
    const opened = await server.request("GET", "/resolve/room-link", {
      user: "",
    });
    expect(opened.status).toBe(404);
    const { body } = await server.request("GET", "/active", { user: "owner" });
    expect(body.shares.map((share: { id: string }) => share.id)).not.toContain(
      "room",
    );
    expect((await fetch(`${server.url}/rooms`)).status).not.toBe(200);
    expect(
      server.sqlite.prepare("SELECT name FROM p_session_sharing_rooms").all(),
    ).toEqual([{ name: "Ops" }]);
  });

  it("stays off where the plugin was off or missing", async () => {
    await upgrade(true);
    expect(await server.ctx.settings.get("globallyEnabled")).toBe(false);
    const opened = await server.request("GET", "/resolve/new-link", {
      user: "",
    });
    expect(opened.status).toBe(404);
  });
});
