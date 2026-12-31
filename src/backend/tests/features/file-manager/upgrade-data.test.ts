/**
 * Rows the File Manager plugin wrote stay readable once core owns the
 * feature: same tables, same columns, same routes.
 */

import { afterEach, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./helpers.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

describe("data the plugin wrote", () => {
  it("lists recent, pinned, shortcut and transfer rows", async () => {
    server = await startServer();
    const sqlite = server.db.sqlite;
    sqlite.exec("INSERT INTO ssh_data (id) VALUES (1), (2)");
    sqlite.exec(`
      INSERT INTO p_file_manager_recent (user_id, host_id, name, path)
        VALUES ('user-1', 1, 'hosts', '/etc/hosts');
      INSERT INTO p_file_manager_pinned (user_id, host_id, name, path)
        VALUES ('user-1', 1, 'nginx.conf', '/etc/nginx/nginx.conf');
      INSERT INTO p_file_manager_shortcuts (user_id, host_id, name, path)
        VALUES ('user-1', 1, 'logs', '/var/log');
      INSERT INTO p_file_manager_transfer_recent
        (user_id, source_host_id, dest_host_id, dest_path, dest_path_label)
        VALUES ('user-1', 1, 2, '/srv/backup', 'backup');
    `);

    const recent = await server.request("GET", "/recent?hostId=1");
    expect(recent.body).toEqual([
      expect.objectContaining({ name: "hosts", path: "/etc/hosts" }),
    ]);
    const pinned = await server.request("GET", "/pinned?hostId=1");
    expect(pinned.body).toEqual([
      expect.objectContaining({ path: "/etc/nginx/nginx.conf" }),
    ]);
    const shortcuts = await server.request("GET", "/shortcuts?hostId=1");
    expect(shortcuts.body).toEqual([
      expect.objectContaining({ name: "logs", path: "/var/log" }),
    ]);
    const transfers = await server.request(
      "GET",
      "/transfer-recent?sourceHostId=1",
    );
    expect(transfers.body).toEqual([
      expect.objectContaining({ destHostId: 2, destPath: "/srv/backup" }),
    ]);

    const other = await server.request("GET", "/recent?hostId=1", {
      user: "user-2",
    });
    expect(other.body).toEqual([]);
  });
});
