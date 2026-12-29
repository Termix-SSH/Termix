import express, { type RequestHandler } from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  admin: true,
  audited: [] as unknown[][],
}));

vi.mock("../../../logging/logger.js", () => ({
  authLogger: { error: vi.fn() },
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  auditSettingChange: async (_req: unknown, ...rest: unknown[]) => {
    h.audited.push(rest);
  },
}));
vi.mock("../../../users/current-user.js", () => ({
  requireCurrentAdmin: async () => (h.admin ? { id: "u1" } : null),
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  getCurrentSettingValue: (key: string) => h.settings.get(key) ?? null,
  createCurrentSettingsRepository: () => ({
    set: async (key: string, value: string) => {
      h.settings.set(key, value);
    },
  }),
}));

const { registerSignInMessageRoutes } =
  await import("../../../users/routes/sign-in-message-routes.js");

// Signed in when the request says so, as the real middleware decides.
const authenticate: RequestHandler = (req, res, next) => {
  if (!req.headers.authorization) return res.status(401).end();
  next();
};
const router = express.Router();
registerSignInMessageRoutes(router, authenticate);
const app = express().use(express.json()).use("/users", router);

const read = () => request(app).get("/users/sign-in-message");
const write = (message: unknown) =>
  request(app)
    .patch("/users/sign-in-message")
    .set("authorization", "Bearer x")
    .send({ message });

beforeEach(() => {
  h.settings.clear();
  h.admin = true;
  h.audited = [];
});

describe("sign in message", () => {
  it("is empty until an admin writes one, then anyone can read it", async () => {
    expect((await read()).body).toEqual({ message: "" });
    const saved = await write("Authorized use only\nAsk Sam");
    expect(saved.body).toEqual({ message: "Authorized use only\nAsk Sam" });
    expect((await read()).body).toEqual(saved.body);
    expect(h.audited).toEqual([
      ["sign_in_message", "Authorized use only\nAsk Sam"],
    ]);
  });

  it("can be cleared", async () => {
    await write("Hello");
    await write("  \n ");
    expect((await read()).body).toEqual({ message: "" });
  });

  it("takes 500 characters and no more", async () => {
    expect((await write("a".repeat(500))).status).toBe(200);
    expect((await write("b".repeat(501))).status).toBe(400);
    expect((await read()).body.message).toBe("a".repeat(500));
  });

  it("refuses anything but text", async () => {
    for (const value of [undefined, 5, null, ["a"], { a: 1 }]) {
      expect((await write(value)).status).toBe(400);
    }
  });

  it("removes control and direction override characters", async () => {
    const saved = await write(
      "one\r\ntwo\rthree\u2028four\t\u202Efive\u2066\u200F\u061C\u0000\u001B\u0085 six",
    );
    expect(saved.body.message).toBe("one\ntwo\nthree\nfour five six");
  });

  it("keeps HTML as the text it is", async () => {
    const html = "<img src=x onerror=alert(1)> [a](http://x)";
    expect((await write(html)).body.message).toBe(html);
  });

  it("is not writable without an admin", async () => {
    expect(
      (
        await request(app)
          .patch("/users/sign-in-message")
          .send({ message: "x" })
      ).status,
    ).toBe(401);
    h.admin = false;
    expect((await write("x")).status).toBe(403);
    expect((await read()).body).toEqual({ message: "" });
    expect(h.audited).toEqual([]);
  });
});
