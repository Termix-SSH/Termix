/** A saved login goes on the user's own hosts only, and leaves no trace on others. */
import express from "express";
import request from "supertest";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  WEB_01,
  type World,
} from "../trash/trash-world.js";

let world: World;
let app: express.Express;
let credentialId: number;

beforeAll(async () => {
  world = await openWorld();
  const { AuthManager } = await import("../../auth/auth-manager.js");
  const signedIn: express.RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = TEST_USER;
    next();
  };
  vi.spyOn(AuthManager.getInstance(), "createAuthMiddleware").mockReturnValue(
    signedIn as never,
  );
  const { createCurrentCredentialRepository } =
    await import("../../database/repositories/factory.js");
  const made = await createCurrentCredentialRepository().createEncryptedForUser(
    TEST_USER,
    {
      userId: TEST_USER,
      name: "New login",
      authType: "password",
      username: "deploy",
    } as never,
  );
  credentialId = Number(made.id);
  const routes = await import("../../credentials/routes/credentials.js");
  app = express();
  app.use(express.json());
  app.use("/credentials", routes.default);
}, 60_000);
afterAll(() => {
  vi.restoreAllMocks();
  world?.close();
});

it("GHSA-47wc-2v23-x8h5: someone else's host answers like a missing one", async () => {
  world.sqlite
    .prepare("UPDATE ssh_data SET user_id = ? WHERE id = ?")
    .run(ALICE, WEB_01);
  const state = () => ({
    host: world.rows("SELECT * FROM ssh_data WHERE id = ?", WEB_01),
    usage: world.rows("SELECT * FROM ssh_credential_usage"),
  });
  const before = state();
  const apply = (id: number) =>
    request(app).post(`/credentials/${credentialId}/apply-to-host/${id}`);

  const theirs = await apply(WEB_01);
  const missing = await apply(999_999);
  expect(theirs.status).toBe(404);
  expect(missing.status).toBe(404);
  expect(theirs.body).toEqual(missing.body);
  expect(state()).toEqual(before);
});
