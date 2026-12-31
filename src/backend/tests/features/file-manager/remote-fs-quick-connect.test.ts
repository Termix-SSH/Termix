import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { registerRemoteRoutes } from "../../../features/file-manager/remote-fs/routes.js";
import { webdavProtocol } from "../../../features/file-manager/remote-fs/webdav.js";
import { smbProtocol } from "../../../features/file-manager/remote-fs/smb.js";
import { ftpProtocol } from "../../../features/file-manager/remote-fs/ftp.js";
import { manifest } from "./helpers.js";

vi.mock(
  "../../../features/file-manager/remote-fs/start-worker.js",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    startRemoteWorker: (await import("./remote-worker.js")).startBundledWorker,
  }),
);

// "dav.example" stands in for a LAN name; every other address goes through
// the real check, which refuses loopback.
vi.mock("../../../hosts/typed-address.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../../hosts/typed-address.js")>();
  return {
    ...real,
    typedAddress: async (host: string) =>
      host === "dav.example" ? "127.0.0.1" : real.typedAddress(host),
  };
});

const auth = `Basic ${Buffer.from("box:secret").toString("base64")}`;
const seenHosts: string[] = [];
const dav = http.createServer((req, res) => {
  seenHosts.push(String(req.headers.host));
  if (req.headers.authorization !== auth) {
    res.writeHead(401).end();
    return;
  }
  if (req.method !== "PROPFIND") {
    res.writeHead(405).end();
    return;
  }
  res.writeHead(207, { "Content-Type": "application/xml" });
  res.end(
    '<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">' +
      "<D:response><D:href>/dav/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>" +
      "<D:response><D:href>/dav/notes.txt</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>3</D:getcontentlength></D:prop></D:propstat></D:response>" +
      "</D:multistatus>",
  );
});

let app: http.Server;
let base = "";
let davPort = 0;
let actor = "user-1";

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  await new Promise<void>((resolve) => dav.listen(0, "127.0.0.1", resolve));
  davPort = (dav.address() as AddressInfo).port;
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    sandbox: true,
    capabilities: manifest.capabilities,
  });
  const server = express();
  server.use(express.json());
  server.use((_req, _res, next) => {
    mock.setActor(actor);
    next();
  });
  registerRemoteRoutes(server, mock.ctx, webdavProtocol);
  app = http.createServer(server);
  await new Promise<void>((resolve) => app.listen(0, resolve));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/webdav`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => app.close(() => resolve()));
  await new Promise<void>((resolve) => dav.close(() => resolve()));
});

const quick = (extra: Record<string, unknown> = {}) => ({
  ip: "dav.example",
  port: davPort,
  username: "box",
  password: "secret",
  fields: { https: "false", path: "/dav/" },
  ...extra,
});

describe("quick connect files over WebDAV", () => {
  it("opens a typed address with the typed login and lists it", async () => {
    const connected = await call("POST", "/connect", {
      sessionId: "quick-1",
      quick: quick(),
    });
    expect(connected.status).toBe(200);
    // Dialed at the checked address, but asked for under the typed name.
    expect(seenHosts.at(-1)).toBe(`dav.example:${davPort}`);
    const list = await call("GET", "/listFiles?sessionId=quick-1&path=/");
    expect(list.body.files).toEqual([
      expect.objectContaining({ name: "notes.txt", type: "file", size: 3 }),
    ]);
  });

  it("refuses loopback and the server's own names", async () => {
    for (const ip of ["127.0.0.1", "localhost", "[::1]", "169.254.169.254"]) {
      const res = await call("POST", "/connect", {
        sessionId: "quick-2",
        quick: quick({ ip }),
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Quick Connect cannot reach this address");
    }
  });

  it("needs an address and a valid port", async () => {
    for (const bad of [{ ip: "" }, { port: 70000 }, { port: "x" }]) {
      const res = await call("POST", "/connect", {
        sessionId: "quick-3",
        quick: quick(bad),
      });
      expect(res.status).toBe(400);
    }
  });

  it("reports a refused login", async () => {
    const res = await call("POST", "/connect", {
      sessionId: "quick-4",
      quick: quick({ password: "wrong" }),
    });
    expect(res.status).toBe(502);
  });

  it("keeps a quick session to the user who opened it", async () => {
    await call("POST", "/connect", { sessionId: "quick-5", quick: quick() });
    actor = "user-2";
    try {
      const list = await call("GET", "/listFiles?sessionId=quick-5&path=/");
      expect(list.status).toBe(400);
      const other = await call("POST", "/connect", {
        sessionId: "quick-5",
        quick: quick(),
      });
      expect(other.status).toBe(200);
    } finally {
      actor = "user-1";
    }
    // The other person's session with the same id took nothing away.
    const mine = await call("GET", "/listFiles?sessionId=quick-5&path=/");
    expect(mine.status).toBe(200);
  });
});

describe("quick connect settings", () => {
  it("reads FTP options from the typed fields", () => {
    expect(ftpProtocol.quickSettings({}, null, "nas")).toEqual({
      port: 21,
      secure: "none",
      allowSelfSigned: false,
      serverName: "nas",
    });
    expect(
      ftpProtocol.quickSettings(
        { secure: "explicit", allowSelfSigned: "true" },
        2121,
        "nas",
      ),
    ).toMatchObject({ port: 2121, secure: "explicit", allowSelfSigned: true });
    expect(
      ftpProtocol.quickSettings({ secure: "bogus" }, null, "nas").secure,
    ).toBe("none");
  });

  it("reads WebDAV options, HTTPS on unless turned off", () => {
    expect(webdavProtocol.quickSettings({}, null, "nas")).toMatchObject({
      https: true,
      port: 443,
      basePath: "",
    });
    expect(
      webdavProtocol.quickSettings(
        { https: "false", path: "remote.php/dav/" },
        null,
        "nas",
      ),
    ).toMatchObject({ https: false, port: 80, basePath: "/remote.php/dav" });
  });

  it("reads the SMB share and domain", () => {
    expect(
      smbProtocol.quickSettings({ share: " media " }, null, "nas"),
    ).toEqual({ port: 445, share: "media", domain: "WORKGROUP" });
    expect(
      smbProtocol.quickSettings({ share: "s", domain: "CORP" }, 4445, "nas"),
    ).toEqual({ port: 4445, share: "s", domain: "CORP" });
  });
});
