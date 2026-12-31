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
const resyncHost = vi.fn(async () => {});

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
  const { SharedHostSecretsManager } =
    await import("../../rbac/shared-host-secrets-manager.js");
  vi.spyOn(
    SharedHostSecretsManager.getInstance(),
    "resyncHost",
  ).mockImplementation(resyncHost as never);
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

const apply = (id: number, hostId: number) =>
  request(app).post(`/credentials/${id}/apply-to-host/${hostId}`);

it("saves the credential on the host like any other host edit", async () => {
  const res = await apply(credentialId, WEB_01);
  expect(res.status).toBe(200);
  const [host] = world.rows("SELECT * FROM ssh_data WHERE id = ?", WEB_01);
  expect(host.auth_type).toBe("credential");
  expect(host.credential_id).toBe(credentialId);
  expect(host.password).toBeNull();
  expect(host.key).toBeNull();
  // The host keeps this login when its folder has another one.
  expect(JSON.parse(String(host.default_overrides)).core).toContain("auth");
  // People the host is shared with get the new login.
  expect(resyncHost).toHaveBeenCalledWith(WEB_01);
  expect(
    world.rows(
      "SELECT 1 FROM audit_logs WHERE action = 'update_host' AND resource_id = ?",
      String(WEB_01),
    ),
  ).toHaveLength(1);
});

it("answers 404 for a host or credential that is not the user's", async () => {
  expect((await apply(credentialId, 999_999)).status).toBe(404);
  expect((await apply(999_999, WEB_01)).status).toBe(404);
  expect((await apply(credentialId, NaN)).status).toBe(400);
  world.sqlite
    .prepare("UPDATE ssh_data SET user_id = ? WHERE id = ?")
    .run(ALICE, WEB_01);
  expect((await apply(credentialId, WEB_01)).status).toBe(404);
});
