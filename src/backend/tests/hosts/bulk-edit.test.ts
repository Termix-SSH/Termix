import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type RequestHandler } from "express";
import request from "supertest";

type Saved = {
  hostId: string;
  hostData: Record<string, unknown>;
  columns: Record<string, unknown>;
  protocolAuthPatch?: Map<string, unknown> | null;
  batch?: unknown;
};

const state = vi.hoisted(() => ({
  hosts: [] as Array<Record<string, unknown> & { id: number }>,
  access: {} as Record<number, "owner" | "edit" | "connect">,
  saves: [] as Saved[],
  settings: [] as Array<[string, string, string, unknown]>,
  own: [] as Array<{ ids: number[]; change: unknown }>,
  recomputed: [] as number[][],
  desktop: {} as Record<number, Record<string, Record<string, unknown>>>,
  manifest: {
    id: "ssh-terminal",
    contributes: { settings: { host: { fields: [] as unknown[] } } },
  },
}));

vi.mock("../../logging/logger.js", () => ({
  databaseLogger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  sshLogger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  pluginLogger: { warn: vi.fn() },
}));
vi.mock("../../audit/audit-logger.js", () => ({
  logAudit: async () => {},
  getAuditUsername: async () => "me",
  getRequestMeta: () => ({}),
}));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentHostRepository: () => ({}),
  createCurrentHostDefaultsRepository: () => ({
    listHosts: async ({ hostIds }: { hostIds: number[] }) =>
      state.hosts.filter((host) => hostIds.includes(host.id)),
  }),
}));
vi.mock("../../rbac/permission-manager.js", () => {
  const accessTo = (id: number, action = "connect") => {
    const level = state.access[id];
    return {
      hasAccess: !!level && (action === "connect" || level !== "connect"),
      isOwner: level === "owner",
    };
  };
  return {
    PermissionManager: {
      getInstance: () => ({
        canAccessHost: async (_user: string, id: number, action: string) =>
          accessTo(id, action),
        hostAccessChecker: async () => accessTo,
      }),
    },
  };
});
vi.mock("../../hosts/host-update.js", () => ({
  saveHostEdit: async (input: Saved) => {
    if (input.hostId === "9") throw new Error("disk full: /secret/path");
    if (
      state.access[Number(input.hostId)] !== "owner" &&
      "authType" in input.hostData
    ) {
      return { status: 403, error: "Only the host owner" };
    }
    state.saves.push(input);
    return { host: {} };
  },
}));
vi.mock("../../hosts/usable-credential.js", () => ({
  findUsableCredential: async (id: number) => (id === 5 ? { id } : null),
}));
vi.mock("../../hosts/defaults/overrides.js", () => ({
  changeHostOverrides: async (ids: number[], change: unknown) => {
    state.own.push({ ids, change });
  },
}));
vi.mock("../../hosts/defaults/index.js", () => ({
  loadDefaultsContext: async () => ({ placement: new Map() }),
  applyDefaultsAfterHostWrites: async (ids: number[]) => {
    state.recomputed.push(ids);
  },
}));
vi.mock("../../hosts/defaults/recompute.js", () => ({
  recompute: async () => {},
}));
vi.mock("../../hosts/defaults/service.js", () => ({}));
vi.mock("../../hosts/host-settings-plugins.js", () => ({
  hostSettingsPlugins: () => [state.manifest],
}));
vi.mock("../../hosts/host-plugin-settings.js", () => ({
  setHostPluginEnabled: async () => "ok",
  touchHost: async () => {},
  loadHostPluginSettings: async (ids: number[]) =>
    new Map(ids.map((id) => [id, state.desktop[id] ?? {}])),
}));
vi.mock("../../plugins/settings.js", () => ({
  declaredFields: () => [],
  findField: (_manifest: unknown, _scope: string, key: string) =>
    ({
      theme: { key, type: "string", personal: true },
      fontSize: { key, type: "number", personal: true },
      token: { key, type: "secret" },
      shared: { key, type: "boolean" },
    })[key],
  validateSettingsSave: async () => ({}),
  setSetting: async (
    manifest: { id: string },
    _scope: string,
    hostId: string,
    key: string,
    value: unknown,
  ) => {
    state.settings.push([manifest.id, hostId, key, value]);
    return null;
  },
}));
vi.mock("../../plugins/settings-access.js", () => ({
  canWriteSettingField: async () => true,
}));
vi.mock("../../hosts/routes/host-request.js", () => ({
  notifyStatsHostUpdated: () => {},
}));

const { registerHostBulkRoutes } =
  await import("../../hosts/routes/host-bulk-routes.js");
const { bulkColumns, readBulkChanges } =
  await import("../../hosts/bulk-edit.js");
const { setHostProtocolSource } =
  await import("../../hosts/protocol-auth/registry.js");
const { clearHostLocks, provideHostLocks } =
  await import("../../hosts/locks.js");
const { withEditLock } = await import("../../edits/edit-version.js");

const pass: RequestHandler = (req, _res, next) => {
  (req as unknown as { userId: string }).userId = "me";
  next();
};

function app() {
  const router = express.Router();
  registerHostBulkRoutes(router, pass, pass, pass);
  const server = express();
  server.use(express.json());
  server.use(router);
  return server;
}

const host = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: `host ${id}`,
  ip: `10.0.0.${id}`,
  port: 22,
  sshPort: 22,
  enableSsh: true,
  connectionType: "ssh",
  authType: "password",
  username: "root",
  sshOptions: null,
  sharedSource: null,
  ...extra,
});

const edit = (hostIds: number[], changes: unknown) =>
  request(app()).post("/bulk-edit").send({ hostIds, changes });

beforeEach(() => {
  state.hosts = [host(1), host(2), host(3), host(4), host(9)];
  state.access = { 1: "owner", 2: "edit", 3: "connect", 9: "owner" };
  state.saves = [];
  state.settings = [];
  state.own = [];
  state.recomputed = [];
  state.desktop = {};
});
afterEach(() => clearHostLocks());

describe("bulk edit", () => {
  it("saves each host and answers per host", async () => {
    const response = await edit([1, 2, 3, 4, 9], {
      port: 2222,
      jumpHosts: [{ hostId: 2 }],
    }).expect(200);

    expect(response.body.updated).toBe(1);
    expect(response.body.failed).toBe(4);
    expect(
      response.body.results.map(
        (r: { hostId: number; code?: string; name: string | null }) => [
          r.hostId,
          r.code ?? "ok",
          r.name,
        ],
      ),
    ).toEqual([
      [1, "ok", "host 1"],
      [2, "self_jump", "host 2"],
      [3, "denied", "host 3"],
      // Never named: the user can't see it.
      [4, "denied", null],
      [9, "failed", "host 9"],
    ]);
    expect(JSON.stringify(response.body)).not.toContain("/secret/path");
    expect(state.saves[0].columns).toMatchObject({
      port: 2222,
      sshPort: 2222,
      jumpHosts: JSON.stringify([{ hostId: 2 }]),
    });
    expect(state.saves[0].batch).toBeDefined();
    expect(state.recomputed).toEqual([[1]]);
    expect(state.own).toEqual([
      {
        ids: [1],
        change: {
          own: [
            ["core", "sshPort"],
            ["core", "jumpHosts"],
          ],
        },
      },
    ]);
  });

  it("sets a credential on owned hosts and refuses shared ones", async () => {
    const response = await edit([1, 2], { credentialId: 5 }).expect(200);
    expect(response.body.results.map((r: { ok: boolean }) => r.ok)).toEqual([
      true,
      false,
    ]);
    expect(response.body.results[1].code).toBe("owner_only");
    expect(state.saves[0].columns).toMatchObject({
      authType: "credential",
      credentialId: 5,
      overrideCredentialUsername: false,
      password: null,
    });
  });

  it("gives the sign in to the desktop logins of a host without SSH", async () => {
    setHostProtocolSource(
      () =>
        ["rdp", "vnc"].map((id) => ({
          id,
          pluginId: "remote-desktop",
        })) as never,
    );
    const rdp = { "remote-desktop": { enableRdp: true, enableVnc: false } };
    state.hosts = [host(1), host(5, { enableSsh: false })];
    state.access = { 1: "owner", 5: "owner" };
    state.desktop = { 1: rdp, 5: rdp };

    await edit([1, 5], { credentialId: 5 }).expect(200);
    await edit([5], { username: "ops" }).expect(200);
    setHostProtocolSource(() => []);

    expect(state.saves.map((save) => save.protocolAuthPatch)).toEqual([
      null,
      new Map([["rdp", { authType: "credential", credentialId: 5 }]]),
      new Map([["rdp", { username: "ops" }]]),
    ]);
  });

  it("refuses a credential or jump host the user may not use", async () => {
    await edit([1], { credentialId: 6 }).expect(403);
    await edit([1], { jumpHosts: [{ hostId: 4 }] }).expect(403);
    expect(state.saves).toEqual([]);
  });

  it("skips a locked host but still lets personal settings change", async () => {
    provideHostLocks("config", "Hosts config", {
      isLocked: (id) => id === 1,
      note: () => null,
      allowManualCreate: () => true,
    });
    const locked = await edit([1], { username: "admin" }).expect(200);
    expect(locked.body.results[0].code).toBe("locked");

    const personal = await edit([1], {
      pluginSettings: { "ssh-terminal": { theme: "nord", fontSize: 16 } },
    }).expect(200);
    expect(personal.body.updated).toBe(1);
    expect(state.settings).toEqual([
      ["ssh-terminal", "1", "theme", "nord"],
      ["ssh-terminal", "1", "fontSize", 16],
    ]);
    expect(state.saves).toEqual([]);
  });

  it("waits for an edit that is being saved, and builds on it", async () => {
    let finish = () => {};
    const other = withEditLock(
      "host:1",
      () =>
        new Promise<void>((resolve) => {
          finish = () => {
            state.hosts[0].sshOptions = JSON.stringify({
              keepaliveCountMax: 9,
            });
            resolve();
          };
        }),
    );
    const mine = edit([1], { keepaliveInterval: 30 }).expect(200);
    setTimeout(() => finish(), 100);
    await Promise.all([other, mine]);
    expect(JSON.parse(state.saves[0].columns.sshOptions as string)).toEqual({
      keepaliveCountMax: 9,
      keepaliveInterval: 30,
    });
  });

  it("refuses bad input before touching a host", async () => {
    for (const changes of [
      {},
      { nope: 1 },
      { port: 0 },
      { port: "22" },
      { username: " " },
      { agentForwarding: "yes" },
      { jumpHosts: "2" },
      { statusCheckInterval: 1 },
      { pluginSettings: { "ssh-terminal": { token: "x" } } },
      { pluginSettings: { "ssh-terminal": { unknown: 1 } } },
      { pluginSettings: { missing: { a: 1 } } },
    ]) {
      await edit([1], changes).expect(400);
    }
    await edit([], { port: 22 }).expect(400);
    await edit([1.5], { port: 22 }).expect(400);
    expect(state.saves).toEqual([]);
  });
});

describe("the columns a bulk edit writes", () => {
  it("keeps the other SSH options when one changes", () => {
    const stored = host(1, {
      sshOptions: JSON.stringify({ keepaliveCountMax: 9 }),
    });
    const { columns, own } = bulkColumns(
      readBulkChanges({ keepaliveInterval: 30, agentForwarding: true }),
      stored as never,
      true,
    );
    expect(JSON.parse(columns.sshOptions as string)).toEqual({
      keepaliveCountMax: 9,
      keepaliveInterval: 30,
      agentForwarding: true,
      // Turned on now, so the server asks before each use.
      agentAsk: true,
    });
    expect(own).toEqual(["keepaliveInterval", "agentForwarding"]);
  });

  it("makes a new username win over the credential's", () => {
    const stored = host(1, { authType: "credential" }) as never;
    expect(
      bulkColumns({ username: "ops" }, stored, true).columns,
    ).toMatchObject({ username: "ops", overrideCredentialUsername: true });
    // A shared editor can't change how the owner signs in.
    expect(bulkColumns({ username: "ops" }, stored, false).columns).toEqual({
      username: "ops",
    });
  });
});
