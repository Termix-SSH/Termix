import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestSqliteDatabase } from "../../database/repositories/test-support.js";
import { UserPictureRepository } from "../../../database/repositories/user-picture-repository.js";

const h = vi.hoisted(() => ({ repository: null as unknown }));

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentUserPictureRepository: () => h.repository,
}));

const { registerUserPictureRoutes } =
  await import("../../../users/routes/user-picture-routes.js");

let adapter: TestSqliteDatabase;
let pictures: UserPictureRepository;
let server: http.Server;
let base: string;

beforeEach(async () => {
  adapter = new TestSqliteDatabase();
  pictures = new UserPictureRepository(await adapter.connect());
  await adapter.exec(`
    INSERT INTO users (id, username, password_hash)
    VALUES ('u1', 'alice', 'hash'), ('u2', 'bob', 'hash');
  `);
  h.repository = pictures;
  await pictures.save("u1", {
    provider: "1",
    data: Buffer.from("picture bytes").toString("base64"),
    etag: "tag1",
  });

  const app = express();
  app.use(express.json());
  const router = express.Router();
  registerUserPictureRoutes(router, (req, res, next) => {
    const user = req.header("x-user");
    if (!user) return void res.status(401).end();
    (req as unknown as { userId: string }).userId = user;
    next();
  });
  app.use("/users", router);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/users`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await adapter.close();
});

const get = (path: string, user = "u2", headers = {}) =>
  fetch(`${base}${path}`, { headers: { "x-user": user, ...headers } });

const setShown = (user: string, body: unknown) =>
  fetch(`${base}/me/picture`, {
    method: "PUT",
    headers: { "x-user": user, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("profile picture routes", () => {
  it("lists who has one and the caller's own choice", async () => {
    expect(await (await get("/pictures", "u1")).json()).toEqual({
      userId: "u1",
      shown: true,
      pictures: { u1: "tag1" },
    });
    expect(await (await get("/pictures")).json()).toMatchObject({
      userId: "u2",
      shown: null,
    });
  });

  it("serves the picture with its type, nosniff and a cache tag", async () => {
    const response = await get("/u1/picture");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(response.headers.get("etag")).toBe('"tag1"');
    expect(await response.text()).toBe("picture bytes");
    const again = await get("/u1/picture", "u2", {
      "if-none-match": '"tag1"',
      // Without this, fetch asks for a fresh copy.
      "cache-control": "max-age=0",
    });
    expect(again.status).toBe(304);
  });

  it("needs a signed in user", async () => {
    expect((await fetch(`${base}/u1/picture`)).status).toBe(401);
    expect((await fetch(`${base}/pictures`)).status).toBe(401);
  });

  it("serves nothing for a user without one", async () => {
    expect((await get("/u2/picture")).status).toBe(404);
  });

  it("hides the picture from everyone when its owner turns it off", async () => {
    expect((await setShown("u1", { shown: false })).status).toBe(200);
    expect((await get("/u1/picture")).status).toBe(404);
    expect(await (await get("/pictures", "u1")).json()).toEqual({
      userId: "u1",
      shown: false,
      pictures: {},
    });
  });

  it("refuses a bad choice and a user without a picture", async () => {
    expect((await setShown("u1", { shown: "no" })).status).toBe(400);
    expect((await setShown("u2", { shown: true })).status).toBe(404);
  });
});
