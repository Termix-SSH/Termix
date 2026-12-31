import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

const state = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  upserts: [] as Record<string, unknown>[],
}));

vi.mock("../../logging/logger.js", () => ({
  databaseLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () => (req: express.Request, _res: unknown, next: () => void) => {
          (req as unknown as { userId: string }).userId = "user-1";
          next();
        },
    }),
  },
}));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentUserPreferenceRepository: () => ({
    findByUserId: async () => state.row,
    upsert: async (_userId: string, updates: Record<string, unknown>) => {
      state.upserts.push(updates);
      state.row = { ...(state.row ?? {}), ...updates };
    },
  }),
}));
vi.mock("../../preferences/keybinding-validation.js", () => ({
  isValidKeybinding: () => true,
}));

const { default: routes } =
  await import("../../preferences/user-preferences.js");

let server: http.Server;
let baseUrl: string;

beforeEach(async () => {
  state.row = null;
  state.upserts = [];
  const app = express();
  app.use(express.json());
  app.use("/user-preferences", routes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function put(body: unknown) {
  const res = await fetch(`${baseUrl}/user-preferences`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe("user preferences: layout and theme", () => {
  it("reads null for both until chosen", async () => {
    const body = await (await fetch(`${baseUrl}/user-preferences`)).json();
    expect(body).toMatchObject({ layoutId: null, themeId: null });
  });

  it("saves a layout and theme id, and null to follow the default", async () => {
    expect((await put({ layoutId: "fancy", themeId: "nord" })).status).toBe(
      200,
    );
    expect(state.upserts[0]).toMatchObject({
      layoutId: "fancy",
      themeId: "nord",
    });
    const body = await (await fetch(`${baseUrl}/user-preferences`)).json();
    expect(body).toMatchObject({ layoutId: "fancy", themeId: "nord" });

    await put({ layoutId: null });
    expect(state.upserts[1]).toMatchObject({ layoutId: null });
    expect(state.upserts[1]).not.toHaveProperty("themeId");
  });

  it("refuses anything that is not an id", async () => {
    for (const bad of ["Fancy", "../x", "a", 7]) {
      expect((await put({ themeId: bad })).status).toBe(400);
    }
    expect(state.upserts).toHaveLength(0);
  });
});

describe("user preferences: interface font", () => {
  it("reads null until chosen", async () => {
    const body = await (await fetch(`${baseUrl}/user-preferences`)).json();
    expect(body).toMatchObject({ uiFont: null });
  });

  it("saves a font, and empty for the theme's own", async () => {
    expect((await put({ uiFont: "custom:Fira Sans" })).status).toBe(200);
    expect(state.upserts[0]).toMatchObject({ uiFont: "custom:Fira Sans" });
    const body = await (await fetch(`${baseUrl}/user-preferences`)).json();
    expect(body).toMatchObject({ uiFont: "custom:Fira Sans" });
    expect((await put({ uiFont: "" })).status).toBe(200);
    expect(state.upserts[1]).toMatchObject({ uiFont: "" });
  });

  it("refuses a font that is not a short string", async () => {
    expect((await put({ uiFont: 7 })).status).toBe(400);
    expect((await put({ uiFont: "a".repeat(200) })).status).toBe(400);
    expect(state.upserts).toHaveLength(0);
  });
});

describe("user preferences: date format", () => {
  it("stores only values it knows", async () => {
    const dateFormat = JSON.stringify({ hour: "24", order: "no", extra: 1 });
    expect((await put({ dateFormat })).status).toBe(200);
    expect(state.upserts[0]).toMatchObject({
      dateFormat: '{"hour":"24","order":"auto","zone":""}',
    });
  });

  it("clears it with null and refuses other types", async () => {
    expect((await put({ dateFormat: null })).status).toBe(200);
    expect(state.upserts[0]).toMatchObject({ dateFormat: null });
    expect((await put({ dateFormat: 3 })).status).toBe(400);
  });
});
