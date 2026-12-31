/**
 * Every route that hands a saved secret to a person writes who took what, and
 * never the value. A new route like that belongs in ROUTES or ALSO_AUDITED.
 */
import { readFileSync } from "node:fs";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "s3cret-value-1";

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  host: {} as Record<string, unknown>,
  credential: null as Record<string, unknown> | null,
}));

const pass = (_req: unknown, _res: unknown, next: () => void) => next();

vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () => (req: { userId?: string }, _res: unknown, next: () => void) => {
          req.userId = "u1";
          next();
        },
      createDataAccessMiddleware: () => pass,
    }),
  },
}));
vi.mock("../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      requirePermission: () => pass,
      canAccessHost: async () => ({
        hasAccess: true,
        isShared: true,
        permissionLevel: "edit",
      }),
    }),
  },
}));
vi.mock("../../sync/shared-copy-guard.js", () => ({
  rejectSharedCopyWrites: () => pass,
}));
vi.mock("../../crypto/data-crypto.js", () => ({
  DataCrypto: { getUserDataKey: () => Buffer.alloc(32) },
}));
vi.mock("../../hosts/resolve-host-credentials.js", () => ({
  resolveHostCredentials: async (host: unknown) => host,
}));
vi.mock("../../hosts/usable-credential.js", () => ({
  canRevealCredential: async () => true,
}));
vi.mock("../../hosts/host-normalizers.js", async (actual) => ({
  ...(await actual<typeof import("../../hosts/host-normalizers.js")>()),
  transformHostResponse: (host: unknown) => host,
}));
vi.mock("../../hosts/protocol-auth/registry.js", () => ({
  findHostProtocol: (id: string) => (id === "vnc" ? { id } : undefined),
}));
vi.mock("../../hosts/protocol-auth/logins.js", () => ({
  listProtocolLogins: async () => [
    { protocol: "vnc", password: "s3cret-value-1" },
  ],
  listProtocolLoginsForHosts: async () => new Map(),
}));
vi.mock("../../hosts/protocol-auth/protocol-auth.js", () => ({
  toPortableLogins: () => [],
}));
vi.mock("../../plugins/user-data.js", () => ({
  writeUserPluginTables: async () => 0,
}));
vi.mock("../../database/user-extras.js", () => ({
  writeUserExtras: async () => {},
}));
vi.mock("../../hosts/defaults/user-export.js", () => ({
  writeHostDefaultsToExport: async () => {},
}));
vi.mock("../../database/repositories/factory.js", async (actual) => ({
  ...(await actual<typeof import("../../database/repositories/factory.js")>()),
  createCurrentAuditLogRepository: () => ({
    create: async (row: Record<string, unknown>) => {
      h.rows.push(row);
      return { id: h.rows.length, hash: "", prevHash: "" };
    },
  }),
  createCurrentUserRepository: () => ({
    findById: async () => ({ id: "u1", username: "alice", isAdmin: false }),
  }),
  createCurrentHostResolutionRepository: () => ({
    findHostByIdForUser: async () => h.host,
    findHostOwnerId: async () => "owner",
    findHostById: async () => h.host,
  }),
  createCurrentCredentialRepository: () => ({
    findDecryptedByIdForUser: async () => h.credential,
    listDecryptedByUserId: async () => [],
  }),
  createCurrentHostRepository: () => ({
    listDecryptedByUserId: async () => [],
  }),
  createCurrentPluginSettingsRepository: () => ({
    getAllForScopeIds: async () => [],
  }),
  createCurrentSettingsRepository: () => ({ listAll: async () => [] }),
  createCurrentSshCredentialUsageRepository: () => ({
    listByUserId: async () => [],
  }),
}));

const { registerHostReadRoutes } =
  await import("../../hosts/routes/host-read-routes.js");
const { default: credentialRoutes } =
  await import("../../credentials/routes/credentials.js");
const { registerExportRoute } = await import("../../database/export-routes.js");

const signIn = ((req: { userId?: string }, _res: unknown, next: () => void) => {
  req.userId = "u1";
  next();
}) as never;

function app() {
  const server = express();
  const hosts = express.Router();
  registerHostReadRoutes(hosts, {
    authenticateJWT: signIn,
    requireDataAccess: pass,
    hostGuards: { view: pass },
  } as never);
  server.use("/host", hosts);
  server.use("/credentials", credentialRoutes);
  registerExportRoute(server, signIn);
  return server;
}

type RouteCase = [
  name: string,
  method: "get" | "post",
  url: string,
  resourceType: string,
  details: Record<string, unknown>,
];

const ROUTES: RouteCase[] = [
  ...["password", "sudoPassword", "key", "keyPassword"].map(
    (field): RouteCase => [
      `host ${field}`,
      "get",
      `/host/db/host/7/password?field=${field}`,
      "host",
      { fields: [field] },
    ],
  ),
  [
    "protocol password",
    "get",
    "/host/db/host/7/password?protocol=vnc",
    "host",
    { fields: ["password"], protocol: "vnc" },
  ],
  [
    "protocol password from a 2.8 client",
    "get",
    "/host/db/host/7/password?field=vncPassword",
    "host",
    { fields: ["password"], protocol: "vnc" },
  ],
  [
    "shared host login for a desktop",
    "get",
    "/host/db/host/7/local-connection-auth",
    "host",
    { fields: ["password", "key", "keyPassword"] },
  ],
  [
    "saved credential",
    "get",
    "/credentials/3",
    "credential",
    { fields: ["password", "keyPassword"] },
  ],
  [
    "database export",
    "post",
    "/database/export",
    "user",
    { fields: ["export"] },
  ],
];

/** Routes with a test harness of their own: the file and the action. */
const ALSO_AUDITED: Array<[string, string, string]> = [
  [
    "GET /plugin-api/import-export/export and /export/:id",
    "features/import-export/routes.ts",
    "reveal_secret",
  ],
  [
    "POST /plugin-api/import-export/ssh-config-export",
    "features/import-export/routes.ts",
    "reveal_secret",
  ],
  [
    "POST /plugin-api/snippets/secrets/resolve",
    "features/snippets/secrets.ts",
    "snippets_secret_use",
  ],
  [
    "GET /users/admin/export/:userId",
    "users/routes/user-admin-account-routes.ts",
    "admin_export_user_data",
  ],
];

beforeEach(() => {
  h.rows = [];
  h.host = {
    id: 7,
    name: "web1",
    username: "root",
    authType: "password",
    password: SECRET,
    sudoPassword: SECRET,
    key: SECRET,
    keyPassword: SECRET,
  };
  h.credential = {
    id: 3,
    name: "ops",
    authType: "password",
    password: SECRET,
    keyPassword: SECRET,
  };
});

describe("saved secrets shown to a person", () => {
  it.each(ROUTES)("audits: %s", async (_name, method, url, type, details) => {
    const response = await request(app())[method](url);
    expect(response.status).toBe(200);
    expect(h.rows).toHaveLength(1);
    const [row] = h.rows;
    expect(row).toMatchObject({
      userId: "u1",
      username: "alice",
      action: "reveal_secret",
      resourceType: type,
      success: true,
    });
    expect(JSON.parse(String(row.details))).toEqual(details);
    expect(JSON.stringify(row)).not.toContain(SECRET);
    if (type === "host") {
      expect(row).toMatchObject({ resourceId: "7", resourceName: "web1" });
    }
  });

  it("writes nothing when no secret was sent", async () => {
    h.host = { id: 7, name: "web1" };
    h.credential = { id: 3, name: "ops", authType: "key", key: SECRET };
    await request(app()).get("/host/db/host/7/password").expect(404);
    const response = await request(app()).get("/credentials/3").expect(200);
    expect(response.text).not.toContain(SECRET);
    expect(h.rows).toEqual([]);
  });

  it("writes one line for a desktop that keeps connecting", async () => {
    const server = app();
    const url = "/host/db/host/8/local-connection-auth";
    for (let i = 0; i < 5; i++) await request(server).get(url).expect(200);
    expect(h.rows).toHaveLength(1);
  });

  it.each(ALSO_AUDITED)("%s writes its own row", (_route, file, action) => {
    const source = readFileSync(
      new URL(`../../${file}`, import.meta.url),
      "utf8",
    );
    expect(source).toContain(`action: "${action}"`);
  });
});
