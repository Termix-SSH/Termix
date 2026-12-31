import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  WEB_01,
  type World,
} from "../trash/trash-world.js";

let world: World;
let lentJumpHosts: typeof import("../../hosts/lent-jump-hosts.js").lentJumpHosts;
let own: number;
let foreign: number;

const target = { hostId: WEB_01, ip: "10.0.0.5", port: 22 };

function addHost(owner: string, name: string): number {
  return Number(
    world.sqlite
      .prepare(
        "INSERT INTO ssh_data (user_id, name, ip, port, username, auth_type) VALUES (?, ?, 'hop', 22, 'root', 'password')",
      )
      .run(owner, name).lastInsertRowid,
  );
}

function share(level: string, expires: string | null = null): void {
  world.sqlite
    .prepare(
      "INSERT INTO host_access (host_id, user_id, granted_by, permission_level, expires_at) VALUES (?, ?, ?, ?, ?)",
    )
    .run(WEB_01, ALICE, TEST_USER, level, expires);
}

beforeAll(async () => {
  world = await openWorld();
  ({ lentJumpHosts } = await import("../../hosts/lent-jump-hosts.js"));
  own = addHost(TEST_USER, "own hop");
  foreign = addHost(ALICE, "someone else's hop");
  world.sqlite
    .prepare(
      "UPDATE ssh_data SET ip = ?, port = 22, jump_hosts = ? WHERE id = ?",
    )
    .run(
      "10.0.0.5",
      JSON.stringify([{ hostId: own }, { hostId: foreign }]),
      WEB_01,
    );
});

beforeEach(() => {
  world.sqlite.prepare("DELETE FROM host_access").run();
});

afterAll(() => world.close());

describe("jump hosts lent to someone a host is shared with", () => {
  it("are the owner's own ones, from connect up", async () => {
    share("connect");
    expect(await lentJumpHosts(target, ALICE)).toEqual({
      ownerId: TEST_USER,
      hostIds: new Set([own]),
    });
  });

  it.each([
    ["another address", { ip: "10.0.0.6" }],
    ["another port", { port: 5432 }],
    ["a host that isn't saved", { hostId: 0 }],
    ["a host that isn't shared", { hostId: WEB_01 + 1 }],
  ])("are not lent for %s", async (_name, change) => {
    share("manage");
    expect(await lentJumpHosts({ ...target, ...change }, ALICE)).toBeNull();
  });

  it("are not lent without a share or after it ended", async () => {
    expect(await lentJumpHosts(target, ALICE)).toBeNull();
    share("connect", "2020-01-01T00:00:00.000Z");
    expect(await lentJumpHosts(target, ALICE)).toBeNull();
  });

  it("are the owner's to use already", async () => {
    expect(await lentJumpHosts(target, TEST_USER)).toBeNull();
  });
});
