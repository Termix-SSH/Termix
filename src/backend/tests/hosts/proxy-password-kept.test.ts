import express, { type RequestHandler } from "express";
import request from "supertest";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  openWorld,
  TEST_USER,
  WEB_01,
  type World,
} from "../trash/trash-world.js";

let world: World;
let app: express.Express;

beforeAll(async () => {
  world = await openWorld();
  const { registerHostUpdateRoutes } =
    await import("../../hosts/routes/host-update-routes.js");
  const signedIn: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = TEST_USER;
    next();
  };
  const pass: RequestHandler = (_req, _res, next) => next();
  app = express();
  app.use(express.json());
  const hosts = express.Router();
  registerHostUpdateRoutes(hosts, {
    authenticateJWT: signedIn,
    requireDataAccess: pass,
    hostGuards: { view: pass, create: pass, edit: pass, delete: pass },
  });
  app.use("/host", hosts);
}, 60_000);
afterAll(() => world?.close());

it("keeps the proxy password when an edit leaves it out for the same proxy", async () => {
  const stored = () =>
    world.rows("SELECT socks5_password FROM ssh_data WHERE id = ?", WEB_01)[0]
      .socks5_password;
  const host = {
    name: "web",
    ip: "10.0.0.1",
    port: 22,
    username: "root",
    authType: "none",
    useSocks5: true,
    socks5Host: "proxy",
    socks5Port: 1080,
    socks5Username: "me",
  };
  const put = async (body: object) => {
    const res = await request(app).put(`/host/db/host/${WEB_01}`).send(body);
    expect(res.status).toBe(200);
  };
  await put({ ...host, socks5Password: "hidden" });
  const before = stored();
  expect(before).toBeTruthy();
  await put({ ...host, socks5Password: null, notes: "edit" });
  expect(stored()).toBe(before);
  await put({ ...host, socks5Host: "other" });
  expect(stored()).toBeNull();
});
