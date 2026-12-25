import http from "node:http";
import net, { type AddressInfo } from "node:net";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { TLSSocket } from "node:tls";
import express from "express";
import FtpSrv from "ftp-srv";
import { generate } from "selfsigned";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import type { PluginProtocolTarget } from "../../../plugins/sdk/backend.js";
import {
  ftpProtocol,
  toItem,
} from "../../../features/file-manager/remote-fs/ftp.js";
import { registerRemoteRoutes } from "../../../features/file-manager/remote-fs/routes.js";
import { FileInfo } from "basic-ftp";
import { manifest } from "./helpers.js";

vi.mock(
  "../../../features/file-manager/remote-fs/start-worker.js",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    startRemoteWorker: (await import("./remote-worker.js")).startBundledWorker,
  }),
);

let FTP_PORT = 0;
let PASV_MIN = 0;
let root: string;
let ftp: FtpSrv;
let server: http.Server;
let base: string;
let actor: string | undefined = "user-1";

function target(password: string): PluginProtocolTarget {
  return {
    host: {
      id: 7,
      name: "console",
      ip: "127.0.0.1",
      port: 22,
      ownerUserId: "user-1",
      jumpHosts: [],
    },
    shared: false,
    auth: { authType: "direct", username: "box", password, fields: {} },
  };
}

async function call(
  method: string,
  path: string,
  body?: unknown,
  raw?: BodyInit,
  headers: Record<string, string> = {},
) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, body: json, text };
}

function canBind(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

// Fixed ports can sit in a range Windows reserves for Hyper-V, so find a
// block that binds: the control port, then the passive data ports.
async function freeBlock(size: number): Promise<number> {
  for (let base = 40000; base < 48000; base += size) {
    let ok = true;
    for (let port = base; port < base + size && ok; port++) {
      ok = await canBind(port);
    }
    if (ok) return base;
  }
  throw new Error("no free port block");
}

beforeAll(async () => {
  FTP_PORT = await freeBlock(21);
  PASV_MIN = FTP_PORT + 1;
  root = mkdtempSync(join(tmpdir(), "ftp-fm-"));
  writeFileSync(join(root, "hello.txt"), "hello world");
  ftp = new FtpSrv({
    url: `ftp://127.0.0.1:${FTP_PORT}`,
    pasv_url: "127.0.0.1",
    pasv_min: PASV_MIN,
    pasv_max: PASV_MIN + 19,
    anonymous: false,
  });
  ftp.on("login", ({ username, password }, resolve, reject) => {
    if (username === "box" && password === "secret") {
      resolve({ root });
    } else {
      reject(new Error("bad login"));
    }
  });
  await ftp.listen();

  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    sandbox: true,
    capabilities: manifest.capabilities,
    protocolTargets: { "7:ftp": target("secret"), "8:ftp": target("wrong") },
  });
  await mock.ctx.settings.setHost(7, "ftpPort", FTP_PORT);
  await mock.ctx.settings.setHost(8, "ftpPort", FTP_PORT);
  const app = express();
  app.use(express.json());
  app.use((_req, _res, next) => {
    mock.setActor(actor);
    next();
  });
  registerRemoteRoutes(app, mock.ctx, ftpProtocol);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/ftp`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await ftp.close();
  rmSync(root, { recursive: true, force: true });
});

describe("ftp routes", () => {
  it("rejects a wrong password", async () => {
    const res = await call("POST", "/connect", { sessionId: "bad", hostId: 8 });
    expect(res.status).toBe(502);
    expect(res.body).toEqual({});
  });

  it("needs a connection before any file call", async () => {
    const res = await call("GET", "/listFiles?sessionId=none&path=/");
    expect(res.status).toBe(400);
  });

  it("connects, lists, reads, writes and removes", async () => {
    const connect = await call("POST", "/connect", {
      sessionId: "s1",
      hostId: 7,
    });
    expect(connect.status).toBe(200);

    const status = await call("GET", "/status?sessionId=s1");
    expect(status.body.connected).toBe(true);

    const list = await call("GET", "/listFiles?sessionId=s1&path=/");
    expect(list.status).toBe(200);
    expect(list.body.files.map((f: { name: string }) => f.name)).toContain(
      "hello.txt",
    );

    const read = await call("GET", "/readFile?sessionId=s1&path=/hello.txt");
    expect(read.body).toMatchObject({
      content: "hello world",
      encoding: "utf8",
    });

    const write = await call("POST", "/writeFile", {
      sessionId: "s1",
      path: "/note.txt",
      content: "saved",
    });
    expect(write.status).toBe(200);
    expect(readFileSync(join(root, "note.txt"), "utf8")).toBe("saved");

    const folder = await call("POST", "/createFolder", {
      sessionId: "s1",
      path: "/",
      folderName: "games",
    });
    expect(folder.status).toBe(200);
    expect(existsSync(join(root, "games"))).toBe(true);

    const rename = await call("PUT", "/renameItem", {
      sessionId: "s1",
      oldPath: "/note.txt",
      newName: "renamed.txt",
    });
    expect(rename.status).toBe(200);
    expect(existsSync(join(root, "renamed.txt"))).toBe(true);

    const move = await call("PUT", "/moveItem", {
      sessionId: "s1",
      oldPath: "/renamed.txt",
      newPath: "/games/renamed.txt",
    });
    expect(move.status).toBe(200);
    expect(existsSync(join(root, "games", "renamed.txt"))).toBe(true);

    const download = await call("POST", "/downloadFile", {
      sessionId: "s1",
      path: "/hello.txt",
    });
    expect(Buffer.from(download.body.content, "base64").toString()).toBe(
      "hello world",
    );

    const ranged = await call(
      "POST",
      "/downloadFileStream",
      { sessionId: "s1", path: "/hello.txt" },
      undefined,
      { range: "bytes=6-" },
    );
    expect(ranged.text).toBe("world");

    const upload = new FormData();
    upload.append("sessionId", "s1");
    upload.append("path", "/");
    upload.append("file", new Blob(["from browser"]), "up.txt");
    const sent = await call("POST", "/uploadFileStream", undefined, upload);
    expect(sent.status).toBe(200);
    expect(readFileSync(join(root, "up.txt"), "utf8")).toBe("from browser");

    const removed = await call("POST", "/deleteItems", {
      sessionId: "s1",
      paths: ["/up.txt", "/games"],
      directories: ["/games"],
    });
    expect(
      removed.body.results.every((r: { error?: string }) => !r.error),
    ).toBe(true);
    expect(existsSync(join(root, "up.txt"))).toBe(false);
    expect(existsSync(join(root, "games"))).toBe(false);

    for (const [offset, text] of [
      [6, "wor"],
      [0, "hel"],
    ]) {
      const part = await call(
        "GET",
        `/readRange?sessionId=s1&path=/hello.txt&offset=${offset}&length=3`,
      );
      expect(Buffer.from(part.body.data, "base64").toString()).toBe(text);
    }
    // Reading a part must not cost the session.
    const still = await call("GET", "/listFiles?sessionId=s1&path=/");
    expect(still.status).toBe(200);

    await call("POST", "/disconnect", { sessionId: "s1" });
    const after = await call("GET", "/status?sessionId=s1");
    expect(after.body.connected).toBe(false);
  });

  it("keeps a session private to its owner", async () => {
    await call("POST", "/connect", { sessionId: "s2", hostId: 7 });
    actor = "user-2";
    const res = await call("GET", "/listFiles?sessionId=s2&path=/");
    expect(res.status).toBe(403);
    actor = "user-1";
    await call("POST", "/disconnect", { sessionId: "s2" });
  });
});

describe("FTP over TLS", () => {
  it("sends files, also an empty one", async () => {
    const cert = await generate([{ name: "commonName", value: "nas" }], {
      keySize: 2048,
      algorithm: "sha256",
    });
    const port = await freeBlock(6);
    const secure = new FtpSrv({
      url: `ftp://127.0.0.1:${port}`,
      pasv_url: "127.0.0.1",
      pasv_min: port + 1,
      pasv_max: port + 5,
      tls: { key: cert.private, cert: cert.cert },
    });
    secure.on("login", (_login, resolve) => resolve({ root }));
    await secure.listen();
    const login = { host: "127.0.0.1", username: "box", password: "secret" };
    const settings = { port, secure: "explicit" as const };
    try {
      await expect(
        ftpProtocol.open(login, { ...settings, allowSelfSigned: false }),
      ).rejects.toThrow(/self.signed/);
      const fs = await ftpProtocol.open(login, {
        ...settings,
        allowSelfSigned: true,
      });
      await fs.uploadFrom(Readable.from([]), "/empty.txt");
      await fs.uploadFrom(Readable.from([Buffer.from("text")]), "/full.txt");
      expect(readFileSync(join(root, "empty.txt"))).toHaveLength(0);
      expect(readFileSync(join(root, "full.txt"), "utf8")).toBe("text");
      fs.close();
    } finally {
      await secure.close();
    }
  });

  // Without the wait this upload never finishes.
  it("waits for the handshake before it ends an empty file", async () => {
    const cert = await generate([{ name: "commonName", value: "nas" }], {
      keySize: 2048,
      algorithm: "sha256",
    });
    const secure = (socket: net.Socket) =>
      new TLSSocket(socket, {
        isServer: true,
        key: cert.private,
        cert: cert.cert,
      });
    const sockets: net.Socket[] = [];
    // Like vsftpd: says 150 first and starts TLS on the data after that.
    const data = net.createServer((socket) => sockets.push(socket));
    const control = net.createServer((plain) => {
      sockets.push(plain);
      const answer = (socket: net.Socket) => (chunk: Buffer) => {
        const command = String(chunk).slice(0, 4).trim();
        if (command === "AUTH") {
          plain.removeAllListeners("data");
          plain.write("234 go\r\n");
          const tls = secure(plain);
          tls.on("data", answer(tls));
        } else if (command === "EPSV") {
          const { port } = data.address() as AddressInfo;
          socket.write(`229 ok (|||${port}|)\r\n`);
        } else if (command === "STOR") {
          socket.write("150 send it\r\n");
          setTimeout(() => {
            const tls = secure(sockets.at(-1)!);
            tls.on("end", () => socket.write("226 done\r\n")).resume();
          }, 50);
        } else socket.write(command === "PASS" ? "230 in\r\n" : "200 ok\r\n");
      };
      plain.on("data", answer(plain));
      plain.write("220 hi\r\n");
    });
    for (const server of [data, control]) {
      await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
    }
    try {
      const fs = await ftpProtocol.open(
        { host: "127.0.0.1", username: "box", password: "secret" },
        {
          port: (control.address() as AddressInfo).port,
          secure: "explicit",
          allowSelfSigned: true,
        },
      );
      await fs.uploadFrom(Readable.from([]), "/empty.txt");
      fs.close();
    } finally {
      for (const socket of sockets) socket.destroy();
      data.close();
      control.close();
    }
  });
});

describe("toItem", () => {
  it("reads the ls style date when the server sends no MLSD time", () => {
    const info = new FileInfo("notes.txt");
    info.size = 5;
    info.rawModifiedAt = "Jan 02 2024";
    const item = toItem(info, "/files");
    expect(item.modifiedTimestamp).toBe(new Date(2024, 0, 2).getTime() / 1000);
  });
});
