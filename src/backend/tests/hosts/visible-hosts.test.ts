import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../trash/trash-world.js";

let world: World;
let visible: typeof import("../../hosts/visible-hosts.js");
let actor: typeof import("../../plugins/actor.js");
let ids: number[];

beforeAll(async () => {
  world = await openWorld();
  visible = await import("../../hosts/visible-hosts.js");
  actor = await import("../../plugins/actor.js");
  const rows = world.sqlite.prepare("SELECT id FROM ssh_data").all();
  ids = [...rows.map((row) => (row as { id: number }).id), 999_999];
}, 60_000);

afterAll(() => world?.close());

const as = <T>(user: string, work: () => Promise<T>, hostIds?: number[]) =>
  actor.runAsActor(user, "request", work, undefined, {
    ...(hostIds && { apiKeyGrant: { scopes: null, hostIds } }),
  } as never);

describe("filterVisibleHosts", () => {
  it("agrees with a check of each host on its own", async () => {
    for (const user of [TEST_USER, ALICE]) {
      for (const level of ["connect", "view", "edit", "manage"] as const) {
        const one: number[] = [];
        for (const id of ids) {
          const access = await as(user, () =>
            visible.checkHostAccess(id, level),
          );
          if (access.hasAccess) one.push(id);
        }
        const many = await as(user, () =>
          visible.filterVisibleHosts(ids, level),
        );
        expect([...many]).toEqual(one);
      }
    }
  });

  it("keeps a key that is held to some hosts to those", async () => {
    const [first] = ids;
    const seen = await as(TEST_USER, () => visible.filterVisibleHosts(ids), [
      first,
    ]);
    expect([...seen]).toEqual([first]);
  });
});

describe("a host summary", () => {
  it("says when SSH is switched off", async () => {
    const [first] = ids;
    const before = await as(TEST_USER, () => visible.getVisibleHost(first));
    expect(before?.enableSsh).toBe(true);

    world.sqlite
      .prepare("UPDATE ssh_data SET enable_ssh = 0 WHERE id = ?")
      .run(first);

    const after = await as(TEST_USER, () => visible.getVisibleHost(first));
    expect(after?.enableSsh).toBe(false);
    const listed = await as(TEST_USER, () => visible.listVisibleHosts());
    expect(listed.find((host) => host.id === first)?.enableSsh).toBe(false);
  });
});
