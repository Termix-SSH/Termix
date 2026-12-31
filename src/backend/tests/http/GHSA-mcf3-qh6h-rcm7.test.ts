/** GHSA-mcf3-qh6h-rcm7 */
import express, { Router } from "express";
import request from "supertest";
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ router: null as unknown }));
vi.mock("../../logging/logger.js", () => ({
  databaseLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../plugins/http.js", () => ({
  getPluginRouter: (id: string) => (id === "totp" ? state.router : undefined),
  isPluginInstalled: () => false,
  wakePlugin: async () => false,
}));

import {
  CORE_RATE_LIMITS,
  rateLimitMiddleware,
  resetRateLimits,
} from "../../http/rate-limit.js";
import { routingPath } from "../../http/routing-path.js";
import { mountPluginApi } from "../../plugins/routes/plugin-api-routes.js";

beforeEach(() => resetRateLimits());

it("counts a path with a slash at the end as the same path", async () => {
  const app = express();
  app.use(rateLimitMiddleware(CORE_RATE_LIMITS));
  app.post("/users/login", (_req, res) => void res.json({ ok: true }));
  const codes: number[] = [];
  for (let i = 0; i < 31; i++) {
    const path = i % 2 ? "/users/login/" : "/USERS/login";
    codes.push((await request(app).post(path)).status);
  }
  expect(codes.slice(0, 30)).toEqual(Array(30).fill(200));
  expect(codes[30]).toBe(429);
  expect(routingPath("/")).toBe("/");
});

it("serves a feature only under its plain id", async () => {
  const app = express();
  state.router = Router().post("/disable", (_req, res) => {
    res.json({ ok: true });
  });
  mountPluginApi(app);
  const call = async (path: string) =>
    (await request(app).post(`/plugin-api/${path}`)).status;
  expect(await call("totp/disable")).toBe(200);
  expect(await call("%74otp/disable")).toBe(404);
});
