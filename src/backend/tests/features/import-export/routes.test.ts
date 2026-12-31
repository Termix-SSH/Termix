import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type Router } from "express";
import {
  createMockCtx,
  type MockPluginContext,
} from "../../../plugins/sdk/testing.js";
import { PluginCapabilityError } from "../../../plugins/sdk/backend.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { manifest as manifestJson } from "../../../features/import-export/manifest.js";
import { activate } from "../../../features/import-export/activate.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

const manifest = manifestJson as unknown as PluginManifest;

let mock: MockPluginContext;
let server: http.Server;
let port: number;

async function start(permissions: string[] = ["import-export.use"]) {
  let router: Router | null = null;
  mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    router: () => (router = express.Router()),
    permissions,
  });
  // Core's own import, which takes a whole file. The mock only has the
  // public one.
  Object.assign(mock.ctx.hosts, {
    importAll: (rows: unknown[], options: never) =>
      mock.ctx.hosts.importMany(rows, options),
  });
  await activate(await featureContextOf(mock));

  const app = express();
  app.use(express.json({ limit: "32mb" }));
  app.use((_req, _res, next) => {
    mock.setActor("user-1");
    next();
  });
  app.use((req, res, next) => router!(req, res, next));
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  port = (server.address() as AddressInfo).port;
}

beforeEach(async () => {
  await start();
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function request(method: string, path: string, body?: unknown) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

describe("bulk import", () => {
  it("imports the rows and reports the counts", async () => {
    const spy = vi.spyOn(mock.ctx.hosts, "importAll");
    const result = await request("POST", "/bulk-import", {
      hosts: [{ name: "a", ip: "10.0.0.1", port: 22, username: "root" }],
      overwrite: true,
    });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      success: 1,
      updated: 0,
      skipped: 0,
      failed: 0,
      message: "Import completed: 1 created, 0 updated, 0 skipped, 0 failed",
    });
    expect(spy).toHaveBeenCalledWith(expect.any(Array), {
      overwrite: true,
      credentials: undefined,
    });
  });

  it("refuses an empty list", async () => {
    const result = await request("POST", "/bulk-import", { hosts: [] });
    expect(result.status).toBe(400);
  });

  it("takes a whole export at once, up to 10000 hosts", async () => {
    const spy = vi.spyOn(mock.ctx.hosts, "importAll").mockResolvedValue({
      success: 10_000,
      updated: 0,
      skipped: 0,
      failed: 0,
      errors: [],
      createdHostIds: [],
    });
    const hosts = Array.from({ length: 10_000 }, () => ({ ip: "10.0.0.1" }));
    const result = await request("POST", "/bulk-import", { hosts });
    expect(result.status).toBe(200);
    expect(spy.mock.calls[0][0]).toHaveLength(10_000);
  });

  it("refuses more than 10000 hosts", async () => {
    const hosts = Array.from({ length: 10_001 }, () => ({ ip: "10.0.0.1" }));
    const result = await request("POST", "/bulk-import", { hosts });
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/10000/);
  });

  it("passes credential placeholders through", async () => {
    const spy = vi.spyOn(mock.ctx.hosts, "importAll");
    await request("POST", "/bulk-import", {
      hosts: [{ ip: "10.0.0.1" }],
      credentials: [{ alias: "deploy" }],
    });
    expect(spy).toHaveBeenCalledWith(expect.any(Array), {
      overwrite: false,
      credentials: [{ alias: "deploy" }],
    });
  });

  it("answers 403 when the user may not create hosts", async () => {
    vi.spyOn(mock.ctx.hosts, "importAll").mockRejectedValue(
      new Error("The acting user lacks the hosts.create permission"),
    );
    const result = await request("POST", "/bulk-import", {
      hosts: [{ ip: "10.0.0.1" }],
    });
    expect(result.status).toBe(403);
  });

  it("answers 400 with the reason when the import is invalid", async () => {
    vi.spyOn(mock.ctx.hosts, "importAll").mockRejectedValue(
      new Error("An atomic import cannot overwrite existing hosts"),
    );
    const result = await request("POST", "/bulk-import", {
      hosts: [{ ip: "10.0.0.1" }],
    });
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/atomic/);
  });
});

describe("ssh config import", () => {
  it("imports the config text", async () => {
    const spy = vi.spyOn(mock.ctx.hosts, "importSshConfig");
    const result = await request("POST", "/ssh-config-import", {
      content: "Host web\n  HostName 10.0.0.2\n",
    });
    expect(result.status).toBe(200);
    expect(spy).toHaveBeenCalledWith("Host web\n  HostName 10.0.0.2\n", {
      overwrite: false,
    });
  });

  it("refuses a missing config", async () => {
    const result = await request("POST", "/ssh-config-import", {});
    expect(result.status).toBe(400);
  });
});

describe("export", () => {
  it("returns only the hosts for a full export", async () => {
    vi.spyOn(mock.ctx.hosts, "exportMany").mockResolvedValue({
      hosts: [{ exportId: 1, password: "secret" }],
      version: "ignored",
    });
    const result = await request("GET", "/export");
    expect(result.body).toEqual({
      hosts: [{ exportId: 1, password: "secret" }],
    });
  });

  it("answers a plain error when the export breaks", async () => {
    vi.spyOn(mock.ctx.hosts, "exportMany").mockRejectedValue(
      new Error("no such table: ssh_data"),
    );
    for (const path of ["/export", "/export/1"]) {
      const result = await request("GET", path);
      expect(result.status).toBe(500);
      expect(JSON.stringify(result.body)).not.toContain("ssh_data");
    }
  });

  it("asks for a share export without secrets", async () => {
    const spy = vi.spyOn(mock.ctx.hosts, "exportMany").mockResolvedValue({
      hosts: [],
      version: "1",
      credentials: [],
    });
    const result = await request("GET", "/export?share=1");
    expect(spy).toHaveBeenCalledWith({ share: true });
    expect(result.body).toEqual({ hosts: [], version: "1", credentials: [] });
  });

  it("exports one host by id", async () => {
    const spy = vi
      .spyOn(mock.ctx.hosts, "exportMany")
      .mockResolvedValue({ hosts: [{ exportId: 5 }] });
    const result = await request("GET", "/export/5");
    expect(spy).toHaveBeenCalledWith({ hostIds: [5] });
    expect(result.body).toEqual({ exportId: 5 });
  });

  it("keeps the old single host export path", async () => {
    vi.spyOn(mock.ctx.hosts, "exportMany").mockResolvedValue({
      hosts: [{ exportId: 5 }],
    });
    const result = await request("GET", "/db/host/5/export");
    expect(result.body).toEqual({ exportId: 5 });
  });

  it("answers 404 when the host is not the user own", async () => {
    vi.spyOn(mock.ctx.hosts, "exportMany").mockResolvedValue({ hosts: [] });
    const result = await request("GET", "/export/9");
    expect(result.status).toBe(404);
  });

  it("refuses a bad id", async () => {
    const result = await request("GET", "/export/abc");
    expect(result.status).toBe(400);
  });

  it("answers 403 when the export is not allowed", async () => {
    vi.spyOn(mock.ctx.hosts, "exportMany").mockRejectedValue(
      new PluginCapabilityError(manifest.id, "hosts:export"),
    );
    const result = await request("GET", "/export");
    expect(result.status).toBe(403);
  });
});

describe("permission", () => {
  it("blocks every route without the use permission", async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await start([]);
    const result = await request("GET", "/export");
    expect(result.status).toBe(403);
  });
});

describe("app import", () => {
  const csv = (rows: number) =>
    "Label,Hostname/IP,Username,Password\n" +
    Array.from(
      { length: rows },
      (_, i) => `h${i},10.0.${Math.floor(i / 250)}.${i % 250},root,pw${i}`,
    ).join("\n");

  /** The core-only calls the SDK's mock ctx does not have. */
  const graphHosts = (existing = new Map()) => {
    const importGraph = vi.fn(async (hosts: unknown[]) => ({
      success: hosts.length,
      updated: 0,
      skipped: 0,
      failed: 0,
      errors: [],
      createdHostIds: [],
    }));
    Object.assign(mock.ctx.hosts, {
      importGraph,
      findImpliedHosts: vi.fn(async () => existing),
    });
    return importGraph;
  };

  it("previews what it found without sending secrets", async () => {
    const importGraph = graphHosts(new Map([[2, { id: 7, name: "gate" }]]));
    const config = [
      "Host web",
      "  HostName 10.0.0.1",
      "  IdentityFile ~/.ssh/id_web",
      "  ProxyCommand ssh -W %h:%p ops@bastion.example",
      "Host odd",
      "  HostName 10.0.0.2",
      "  ProxyCommand cloudflared access ssh --hostname %h",
    ].join("\n");
    const result = await request("POST", "/app-import", {
      files: [
        { name: "config", content: config },
        { name: "id_web", content: "-----BEGIN OPENSSH PRIVATE KEY-----" },
      ],
      preview: true,
    });
    expect(result.status).toBe(200);
    expect(result.body.format).toBe("sshconfig");
    expect(result.body.hosts).toMatchObject([
      { name: "web", hasKey: true, via: ["gate"] },
      { name: "odd", via: [] },
      { name: "bastion.example", implied: true, existing: "gate" },
    ]);
    expect(JSON.stringify(result.body)).not.toContain("PRIVATE KEY");
    expect(result.body.warnings).toEqual([
      {
        name: "odd",
        code: "proxyCommand",
        detail: "ProxyCommand cloudflared access ssh --hostname %h",
      },
    ]);
    expect(importGraph).not.toHaveBeenCalled();
  });

  it("imports every host in one go", async () => {
    const importGraph = graphHosts();
    const result = await request("POST", "/app-import", {
      files: [{ name: "termius.csv", content: csv(150) }],
      format: "termius",
      overwrite: true,
    });
    expect(result.status).toBe(200);
    expect(importGraph).toHaveBeenCalledTimes(1);
    const [hosts, options] = importGraph.mock.calls[0] as unknown as [
      { row: Record<string, unknown> }[],
      unknown,
    ];
    expect(hosts).toHaveLength(150);
    expect(options).toEqual({ overwrite: true });
    expect(hosts[0].row).toMatchObject({
      ip: "10.0.0.0",
      authType: "password",
      password: "pw0",
    });
    expect(result.body).toMatchObject({ success: 150, failed: 0 });
  });

  it("says when a master password is needed", async () => {
    const xml =
      '<mrng:Connections xmlns:mrng="http://mremoteng.org" EncryptionEngine="AES" BlockCipherMode="GCM" KdfIterations="1000" Protected="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" ConfVersion="2.6"></mrng:Connections>';
    const result = await request("POST", "/app-import", {
      files: [{ name: "confCons.xml", content: xml }],
    });
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ needsPassword: true });
  });

  it("refuses files it cannot read", async () => {
    const unknown = await request("POST", "/app-import", {
      files: [{ name: "x.txt", content: "hello" }],
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.code).toBe("unknownFormat");
    const empty = await request("POST", "/app-import", { files: [] });
    expect(empty.status).toBe(400);
    const badFormat = await request("POST", "/app-import", {
      files: [{ name: "x", content: "a" }],
      format: "winscp",
    });
    expect(badFormat.status).toBe(400);
  });
});

describe("SSH config export", () => {
  const hosts = [
    {
      exportId: 1,
      connectionType: "ssh",
      enableSsh: true,
      name: "web",
      ip: "10.0.0.1",
      port: 22,
      username: "root",
      authType: "key",
      key: "-----BEGIN OPENSSH PRIVATE KEY-----\nabc",
    },
  ];
  const stub = () => {
    vi.spyOn(mock.ctx.hosts, "exportMany").mockResolvedValue({ hosts });
    return vi.spyOn(mock.ctx.audit, "record");
  };

  it("returns the config without keys and logs no reveal", async () => {
    const audit = stub();
    const result = await request("POST", "/ssh-config-export", {});
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ count: 1, keys: [] });
    expect(result.body.config).toContain("Host web");
    expect(JSON.stringify(result.body)).not.toContain("PRIVATE KEY-----");
    expect(audit).not.toHaveBeenCalled();
  });

  it("logs a reveal when key files go out", async () => {
    const audit = stub();
    const result = await request("POST", "/ssh-config-export", {
      hostIds: [1],
      includeKeys: true,
    });
    expect(result.body.keys).toHaveLength(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "reveal_secret", success: true }),
    );
  });

  it("refuses bad host ids", async () => {
    const result = await request("POST", "/ssh-config-export", {
      hostIds: ["1"],
    });
    expect(result.status).toBe(400);
  });
});
