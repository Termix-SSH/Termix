import type Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { addUsers, openRealDatabase } from "../fixtures/real-database.js";

vi.mock("../../auth/auth-manager.js", async () =>
  (await import("../fixtures/real-routes.js")).signedInAs(),
);
const { disableAccount, takeAdminAway } =
  await import("../../auth/account-lifecycle.js");
const { createCurrentUserRepository } =
  await import("../../database/repositories/factory.js");

let sqlite: Database.Database;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ sqlite, close } = await openRealDatabase());
  addUsers(sqlite, "anna", "ben", "guest");
  sqlite.exec("UPDATE users SET is_admin = 1 WHERE id IN ('anna', 'ben')");
});
afterEach(() => close());

const demote = (id: string) =>
  takeAdminAway(id, "Not the last one", () =>
    createCurrentUserRepository().update(id, { isAdmin: false }),
  );
const admins = () =>
  sqlite.prepare("SELECT id FROM users WHERE is_admin = 1").pluck().all();

it("two admins who demote each other at once leave one", async () => {
  const done = await Promise.allSettled([demote("anna"), demote("ben")]);
  expect(done.map((d) => d.status)).toEqual(["fulfilled", "rejected"]);
  expect(admins()).toEqual(["ben"]);
});

it("an admin who is off does not count, and can be changed", async () => {
  const anna = (await createCurrentUserRepository().findById("anna"))!;
  expect(await disableAccount(anna, "left")).toBe(true);
  await expect(demote("ben")).rejects.toMatchObject({ code: "last_admin" });
  await demote("anna");
  expect(admins()).toEqual(["ben"]);
});

it("does not stand in the way of other accounts", async () => {
  await demote("anna");
  await expect(demote("guest")).resolves.toBeTruthy();
});
