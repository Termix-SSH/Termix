import { afterAll, beforeAll, expect, it } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../trash/trash-world.js";

let world: World;
beforeAll(async () => {
  world = await openWorld();
}, 60_000);
afterAll(() => world?.close());

it("makes the ready made roles on an upgraded SQLite server", () => {
  const names = world.rows("SELECT name FROM roles").map(({ name }) => name);
  expect(names).toEqual(
    expect.arrayContaining([
      "admin",
      "user",
      "viewer",
      "operator",
      "auditor",
      "helpdesk",
    ]),
  );
});

it("leaves every account with the role that fits it", () => {
  const roleOf = (userId: string) =>
    world
      .rows(
        "SELECT r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ?",
        userId,
      )
      .map(({ name }) => name);
  expect(roleOf(TEST_USER)).toEqual(["admin"]);
  expect(roleOf(ALICE)).toEqual(["user"]);
});
