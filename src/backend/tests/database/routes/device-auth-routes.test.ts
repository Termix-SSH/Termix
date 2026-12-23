import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const m = vi.hoisted(() => ({
  available: true,
  hostRow: null as { id: number; sharedSource: unknown } | null,
  credentials: [{ id: 5, name: "laptop key" }],
  host: {
    findCredentialId: vi.fn(async () => 5 as number | null),
    setCredential: vi.fn(async () => {}),
    clearCredential: vi.fn(async () => {}),
  },
  folder: {
    findCredentialId: vi.fn(async () => null as number | null),
    setCredential: vi.fn(async () => {}),
    clearCredential: vi.fn(async () => {}),
  },
  connect: vi.fn(async (_u: string, _match: (row: never) => boolean) => {}),
  error: vi.fn(),
  boom: false,
}));

vi.mock("../../../logging/logger.js", () => ({
  sshLogger: { error: m.error, warn: vi.fn(), info: vi.fn() },
}));
vi.mock("../../../hosts/protocol-auth/registry.js", () => ({
  isAuthOverrideProtocol: (p: string) => p === "ssh" || p === "rdp",
}));
vi.mock("../../../hosts/device-auth.js", () => ({
  deviceLoginsAvailable: () => m.available,
  listDeviceCredentials: async () => {
    if (m.boom) throw new Error("boom");
    return m.credentials;
  },
  connectFromDevice: m.connect,
}));
vi.mock(
  "../../../database/repositories/shared-folder-auth-override-repository.js",
  () => ({
    folderAndParents: (folder: string | null) => {
      if (!folder) return [];
      const parts = folder.split("/");
      return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
    },
  }),
);
vi.mock("../../../database/repositories/factory.js", () => {
  const chain = {
    select: () => chain,
    from: () => chain,
    where: () => chain,
    limit: async () => (m.hostRow ? [m.hostRow] : []),
  };
  return {
    createCurrentRepositoryContext: () => ({ drizzle: chain }),
    createCurrentSharedHostAuthOverrideRepository: () => m.host,
    createCurrentSharedFolderAuthOverrideRepository: () => m.folder,
  };
});

const { registerDeviceAuthRoutes } =
  await import("../../../database/routes/device-auth-routes.js");

function app() {
  const a = express();
  a.use(express.json());
  const router = express.Router();
  const auth: express.RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = "u1";
    next();
  };
  registerDeviceAuthRoutes(router, auth, (_req, _res, next) => next());
  a.use("/host", router);
  return a;
}

beforeEach(() => {
  m.available = true;
  m.boom = false;
  m.hostRow = { id: 7, sharedSource: { owner: "o" } };
  for (const repo of [m.host, m.folder])
    for (const fn of Object.values(repo)) fn.mockClear();
  m.connect.mockClear();
  m.error.mockClear();
});

describe("device login routes for shared hosts", () => {
  it("only answers on the desktop", async () => {
    m.available = false;
    const res = await request(app()).get("/host/db/host/7/device-auth/ssh");
    expect(res.status).toBe(404);
  });

  it("reads the device login of a shared copy", async () => {
    const res = await request(app()).get("/host/db/host/7/device-auth/ssh");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ credentialId: 5, credentials: m.credentials });
    expect(m.host.findCredentialId).toHaveBeenCalledWith(7, "u1", "ssh");
  });

  it("refuses own hosts and unknown protocols", async () => {
    expect(
      (await request(app()).get("/host/db/host/7/device-auth/ftp")).status,
    ).toBe(404);
    m.hostRow = { id: 7, sharedSource: null };
    expect(
      (await request(app()).get("/host/db/host/7/device-auth/ssh")).status,
    ).toBe(404);
    m.hostRow = null;
    expect(
      (
        await request(app())
          .put("/host/db/host/7/device-auth/ssh")
          .send({ credentialId: 5 })
      ).status,
    ).toBe(404);
  });

  it("sets, checks and clears the device login", async () => {
    const set = await request(app())
      .put("/host/db/host/7/device-auth/rdp")
      .send({ credentialId: 5 });
    expect(set.body).toEqual({ credentialId: 5 });
    expect(m.host.setCredential).toHaveBeenCalledWith(7, "u1", "rdp", 5);
    const match = m.connect.mock.calls[0][1] as (row: {
      id: number;
    }) => boolean;
    expect(match({ id: 7 })).toBe(true);
    expect(match({ id: 8 })).toBe(false);

    const bad = await request(app())
      .put("/host/db/host/7/device-auth/rdp")
      .send({ credentialId: 99 });
    expect(bad.status).toBe(400);

    const clear = await request(app())
      .put("/host/db/host/7/device-auth/rdp")
      .send({ credentialId: null });
    expect(clear.body).toEqual({ credentialId: null });
    expect(m.host.clearCredential).toHaveBeenCalledWith(7, "u1", "rdp");
  });

  it("logs and answers 500 when something breaks", async () => {
    m.boom = true;
    const get = await request(app()).get("/host/db/host/7/device-auth/ssh");
    expect(get.status).toBe(500);
    const put = await request(app())
      .put("/host/db/host/7/device-auth/ssh")
      .send({ credentialId: 5 });
    expect(put.status).toBe(500);
    expect(m.error).toHaveBeenCalled();
  });
});

describe("device login routes for shared folders", () => {
  it("needs a folder and a known protocol", async () => {
    expect(
      (await request(app()).get("/host/device-auth/folder/ssh")).status,
    ).toBe(400);
    expect(
      (await request(app()).get("/host/device-auth/folder/ftp?folder=a"))
        .status,
    ).toBe(400);
    expect(
      (
        await request(app())
          .put("/host/device-auth/folder/ssh")
          .send({ folder: "  ", credentialId: 5 })
      ).status,
    ).toBe(400);
  });

  it("reads, sets and clears a folder login", async () => {
    const get = await request(app()).get(
      "/host/device-auth/folder/ssh?folder=prod",
    );
    expect(get.body).toEqual({
      credentialId: null,
      credentials: m.credentials,
    });
    expect(m.folder.findCredentialId).toHaveBeenCalledWith("u1", "prod", "ssh");

    const set = await request(app())
      .put("/host/device-auth/folder/ssh")
      .send({ folder: "prod", credentialId: 5 });
    expect(set.body).toEqual({ credentialId: 5 });
    expect(m.folder.setCredential).toHaveBeenCalledWith("u1", "prod", "ssh", 5);
    const match = m.connect.mock.calls[0][1] as (row: {
      folder: string | null;
    }) => boolean;
    expect(match({ folder: "prod/web" })).toBe(true);
    expect(match({ folder: "dev" })).toBe(false);
    expect(match({ folder: null })).toBe(false);

    expect(
      (
        await request(app())
          .put("/host/device-auth/folder/ssh")
          .send({ folder: "prod", credentialId: 42 })
      ).status,
    ).toBe(400);

    const clear = await request(app())
      .put("/host/device-auth/folder/ssh")
      .send({ folder: "prod" });
    expect(clear.body).toEqual({ credentialId: null });
    expect(m.folder.clearCredential).toHaveBeenCalledWith("u1", "prod", "ssh");
  });

  it("answers 500 when the folder lookup breaks", async () => {
    m.boom = true;
    expect(
      (await request(app()).get("/host/device-auth/folder/ssh?folder=a"))
        .status,
    ).toBe(500);
    expect(
      (
        await request(app())
          .put("/host/device-auth/folder/ssh")
          .send({ folder: "a", credentialId: 5 })
      ).status,
    ).toBe(500);
  });
});
