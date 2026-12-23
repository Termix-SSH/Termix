import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

const state = vi.hoisted(() => ({
  userId: "user-1",
  admins: new Set(["admin-1"]),
  prefs: null as { layoutId: string | null; themeId: string | null } | null,
  settings: new Map<string, string>(),
  uiPrefs: new Map<string, string>(),
  audits: [] as unknown[],
}));

vi.mock("../../../logging/logger.js", () => ({
  databaseLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: async (entry: unknown) => {
    state.audits.push(entry);
  },
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));
vi.mock("../../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () => (req: express.Request, _res: unknown, next: () => void) => {
          (req as unknown as { userId: string }).userId = state.userId;
          next();
        },
    }),
  },
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentUserPreferenceRepository: () => ({
    findByUserId: async () => state.prefs,
  }),
  createCurrentUiPreferenceRepository: () => ({
    findByUserId: async (id: string) =>
      state.uiPrefs.has(id)
        ? { userId: id, data: state.uiPrefs.get(id) }
        : null,
    upsert: async (id: string, data: string) => {
      state.uiPrefs.set(id, data);
    },
  }),
  createCurrentUserRepository: () => ({
    findById: async (id: string) => ({
      id,
      username: id,
      isAdmin: state.admins.has(id),
    }),
  }),
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => state.settings.get(key) ?? null,
    set: async (key: string, value: string) => {
      state.settings.set(key, value);
    },
    delete: async (key: string) => {
      state.settings.delete(key);
    },
  }),
}));
const gallery = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  import: vi.fn(),
}));
vi.mock("../../../plugins/theme-gallery.js", () => ({
  listCommunityThemes: gallery.list,
  getCommunityTheme: gallery.get,
  importThemeFromUrl: gallery.import,
}));
const { default: lookRoutes } =
  await import("../../../database/routes/look.js");

let server: http.Server;
let baseUrl: string;

beforeEach(async () => {
  state.userId = "user-1";
  state.prefs = null;
  state.settings.clear();
  state.uiPrefs.clear();
  state.audits = [];
  delete process.env.TERMIX_SAFE_MODE;

  const app = express();
  app.use(express.json());
  app.use("/user-preferences/look", lookRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  delete process.env.TERMIX_SAFE_MODE;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function getLook() {
  const res = await fetch(`${baseUrl}/user-preferences/look`);
  return { status: res.status, body: await res.json() };
}

async function putDefaults(body: unknown) {
  const res = await fetch(`${baseUrl}/user-preferences/look/defaults`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe("GET /user-preferences/look", () => {
  it("is all empty on a fresh install", async () => {
    expect((await getLook()).body).toEqual({
      themeId: null,
      defaults: { theme: null },
      themes: [],
      own: null,
      community: null,
      density: "normal",
      safeMode: false,
    });
  });

  it("returns the user's theme, the admin default and safe mode", async () => {
    state.prefs = { layoutId: "retired", themeId: "nord" };
    state.settings.set("ui.theme", "gruvbox");
    process.env.TERMIX_SAFE_MODE = "1";
    expect((await getLook()).body).toEqual({
      themeId: "nord",
      defaults: { theme: "gruvbox" },
      themes: [],
      own: null,
      community: null,
      density: "normal",
      safeMode: true,
    });
  });
});

describe("PUT /user-preferences/look/defaults", () => {
  it("is for admins only", async () => {
    const { status } = await putDefaults({ layout: "x" });
    expect(status).toBe(403);
    expect(state.settings.size).toBe(0);
  });

  it("sets and clears the defaults, and audits it", async () => {
    state.userId = "admin-1";
    let res = await putDefaults({ theme: "nord" });
    expect(res).toEqual({ status: 200, body: { theme: "nord" } });
    res = await putDefaults({ theme: null });
    expect(res.body).toEqual({ theme: null });
    expect(state.audits).toHaveLength(2);
    expect(state.audits[0]).toMatchObject({ action: "update_default_look" });
  });

  it("refuses something that is not an id", async () => {
    state.userId = "admin-1";
    expect((await putDefaults({ theme: "../evil" })).status).toBe(400);
    expect((await putDefaults({ theme: 5 })).status).toBe(400);
    expect(state.settings.size).toBe(0);
  });
});

async function send(method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/user-preferences/look${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const theme = {
  format: 1,
  name: "Mine",
  base: "light",
  tokens: { accent: "#ff0000", row: 32 },
};

describe("PUT /user-preferences/look/own", () => {
  it("saves the own theme and density, and GET returns them", async () => {
    const res = await send("PUT", "/own", { theme, density: "compact" });
    expect(res.status).toBe(200);
    expect(res.body.density).toBe("compact");
    const look = (await getLook()).body;
    expect(look.own).toEqual({
      ...theme,
      tokens: { accent: "#ff0000", row: 32 },
    });
    expect(look.density).toBe("compact");
  });

  it("keeps the rest of the ui preferences", async () => {
    state.uiPrefs.set(
      "user-1",
      JSON.stringify({ preset: "advanced", overrides: {}, onboarding: {} }),
    );
    await send("PUT", "/own", { density: "roomy" });
    const stored = JSON.parse(state.uiPrefs.get("user-1")!);
    expect(stored.preset).toBe("advanced");
    expect(stored.look).toEqual({ density: "roomy" });
  });

  it("clears the own theme with null", async () => {
    await send("PUT", "/own", { theme });
    await send("PUT", "/own", { theme: null });
    expect((await getLook()).body.own).toBeNull();
  });

  it("cleans a hostile file before it is stored", async () => {
    const res = await send("PUT", "/own", {
      theme: {
        format: 1,
        name: "x</style><script>",
        base: "dark",
        tokens: {
          accent: "red; background: url(https://evil.example/x)",
          "font-ui": "Inter; } body { display: none",
          row: 1e9,
          "line-width": -5,
          __proto__: { polluted: true },
          nope: "#fff",
        },
      },
    });
    expect(res.status).toBe(200);
    const stored = JSON.parse(state.uiPrefs.get("user-1")!).look.theme;
    expect(stored.tokens).toEqual({ row: 44, "line-width": 1 });
    expect(JSON.stringify(stored.tokens)).not.toMatch(/url\(|script|;/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("refuses something that is not a theme or a density", async () => {
    expect((await send("PUT", "/own", { density: "huge" })).status).toBe(400);
    expect((await send("PUT", "/own", { theme: { name: "x" } })).status).toBe(
      400,
    );
    expect((await send("PUT", "/own", { theme: { format: 9 } })).status).toBe(
      400,
    );
    expect(state.uiPrefs.size).toBe(0);
  });
});

describe("server themes", () => {
  it("are for admins only", async () => {
    expect((await send("PUT", "/themes/server-blue", theme)).status).toBe(403);
    state.settings.set(
      "ui.themes",
      JSON.stringify([{ id: "server-blue", theme }]),
    );
    expect((await send("DELETE", "/themes/server-blue")).status).toBe(403);
    expect(state.audits).toHaveLength(0);
  });

  it("are added, replaced, listed for everyone and removed", async () => {
    state.userId = "admin-1";
    let res = await send("PUT", "/themes/server-blue", theme);
    expect(res.status).toBe(200);
    res = await send("PUT", "/themes/server-blue", { ...theme, name: "Blue" });
    expect(res.body.themes).toHaveLength(1);
    state.userId = "user-1";
    const look = (await getLook()).body;
    expect(look.themes).toEqual([
      { id: "server-blue", theme: { ...theme, name: "Blue" } },
    ]);
    state.userId = "admin-1";
    res = await send("DELETE", "/themes/server-blue");
    expect(res.body.themes).toEqual([]);
    expect(state.settings.has("ui.themes")).toBe(false);
    expect((await send("DELETE", "/themes/server-blue")).status).toBe(404);
    expect(state.audits.map((a) => (a as { action: string }).action)).toEqual([
      "save_server_theme",
      "save_server_theme",
      "delete_server_theme",
    ]);
  });

  it("refuse bad ids, bad files and more than 20", async () => {
    state.userId = "admin-1";
    expect((await send("PUT", "/themes/blue", theme)).status).toBe(400);
    expect((await send("PUT", "/themes/server-..", theme)).status).toBe(400);
    expect(
      (await send("PUT", "/themes/server-x", { format: "1" })).status,
    ).toBe(400);
    const big = { ...theme, name: "x".repeat(40_000) };
    expect((await send("PUT", "/themes/server-x", big)).status).toBe(400);
    for (let i = 0; i < 20; i++)
      await send("PUT", `/themes/server-t${i}`, theme);
    expect((await send("PUT", "/themes/server-t20", theme)).status).toBe(400);
  });

  it("drop a stored entry that is broken", async () => {
    state.settings.set(
      "ui.themes",
      JSON.stringify([
        { id: "server-ok", theme },
        { id: "../evil", theme },
        { id: "server-bad", theme: { format: 5 } },
      ]),
    );
    expect(
      (await getLook()).body.themes.map((t: { id: string }) => t.id),
    ).toEqual(["server-ok"]);
  });
});

describe("community themes", () => {
  const community = { id: "evergreen", theme };

  it("keeps the applied theme on the account and clears it with null", async () => {
    const res = await send("PUT", "/own", {
      community: {
        id: "evergreen",
        theme: { ...theme, tokens: { ...theme.tokens, bad: "url(x)" } },
      },
    });
    expect(res.body.community).toEqual(community);
    expect((await getLook()).body.community).toEqual(community);
    await send("PUT", "/own", { density: "roomy" });
    expect((await getLook()).body.community).toEqual(community);
    await send("PUT", "/own", { community: null });
    expect((await getLook()).body.community).toBeNull();
  });

  it("refuses something that is not a theme", async () => {
    for (const bad of [
      { id: "../x", theme },
      { id: "evergreen", theme: "nope" },
      "x",
    ]) {
      expect((await send("PUT", "/own", { community: bad })).status).toBe(400);
    }
  });

  it("lists themes and gets one", async () => {
    gallery.list.mockResolvedValue([{ id: "evergreen" }]);
    gallery.get.mockResolvedValueOnce(theme).mockResolvedValueOnce(null);
    expect((await send("GET", "/community")).body).toEqual({
      themes: [{ id: "evergreen" }],
    });
    expect((await send("GET", "/community/evergreen")).body).toEqual({ theme });
    expect((await send("GET", "/community/gone")).status).toBe(404);
  });

  it("answers 502 without details when the registry is down", async () => {
    gallery.list.mockRejectedValue(new Error("10.0.0.1 refused"));
    gallery.get.mockRejectedValue(new Error("10.0.0.1 refused"));
    for (const path of ["/community", "/community/evergreen"]) {
      const res = await send("GET", path);
      expect(res).toEqual({
        status: 502,
        body: { error: "Community themes can't be reached" },
      });
    }
  });

  it("imports from a URL and passes the reason on", async () => {
    gallery.import
      .mockResolvedValueOnce({ ok: true, theme })
      .mockResolvedValueOnce({ ok: false, error: "too-big" });
    const url = "https://example.com/t.json";
    expect((await send("POST", "/import", { url })).body).toEqual({ theme });
    expect(await send("POST", "/import", { url })).toEqual({
      status: 400,
      body: { error: "too-big" },
    });
    expect((await send("POST", "/import", {})).body.error).toBe("bad-url");
    expect(gallery.import).toHaveBeenCalledTimes(2);
  });
});
