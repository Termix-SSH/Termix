import http from "node:http";
import net, { type AddressInfo } from "node:net";
import type { Readable, Writable } from "node:stream";
import express from "express";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { RemoteTakenError } from "../../../features/file-manager/remote-fs/limits.js";
import { registerRemoteRoutes } from "../../../features/file-manager/remote-fs/routes.js";
import type { RemoteFs } from "../../../features/file-manager/remote-fs/types.js";
import { manifest } from "./helpers.js";

/** The routes every protocol shares, over a file system in memory. */

const files = new Map<string, Buffer>();
/** What the server claims a file to be long, when that is not true. */
const claims = new Map<string, number>();
let changes: string[] = [];
let uploadBroke: Promise<unknown> | null = null;
/** Ends the last session from the side of the server. */
let hangUp = () => {};

const memoryFs = (): RemoteFs => {
  let closed = false;
  hangUp = () => {
    closed = true;
  };
  return {
    get closed() {
      return closed;
    },
    close: () => {
      closed = true;
    },
    home: async () => "/",
    list: async () => [],
    async downloadTo(sink: Writable, path, start) {
      const data = files.get(path);
      if (!data) throw new Error("not found");
      sink.end(data.subarray(start));
    },
    readRange: async (path, start, length) =>
      files.get(path)!.subarray(start, start + length),
    size: async (path) => claims.get(path) ?? files.get(path)?.length ?? 0,
    async uploadFrom(source: Readable, path, overwrite = true) {
      if (files.has(path) && !overwrite) {
        source.resume();
        throw new RemoteTakenError();
      }
      const reading = source.toArray();
      uploadBroke = reading.then(
        () => null,
        (error: unknown) => error,
      );
      files.set(path, Buffer.concat(await reading));
    },
    mkdir: async (path) => void changes.push(`mkdir ${path}`),
    remove: async (path) => void changes.push(`remove ${path}`),
    rename: async (from, to) => void changes.push(`rename ${from} ${to}`),
    ping: async () => {},
  };
};

let server: http.Server;
let base: string;
let actor = "user-1";
let level = "manage";

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text ? JSON.parse(text) : null,
  };
}

const post = (path: string, body: object = {}) =>
  call("POST", path, { sessionId: "s1", ...body });

beforeAll(async () => {
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    sandbox: true,
    capabilities: manifest.capabilities,
  });
  mock.ctx.hosts.checkAccess = async (_id: number, wanted: string) => ({
    hasAccess: level === "manage" || wanted === "connect",
  });
  const app = express();
  app.use(express.json());
  app.use((_req, _res, next) => {
    mock.setActor(actor);
    next();
  });
  registerRemoteRoutes(app, mock.ctx, {
    id: "box",
    label: "Box",
    openSession: async () => ({ fs: memoryFs(), hostId: 7 }),
  });
  server = http.createServer(app);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/box`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(async () => {
  actor = "user-1";
  level = "manage";
  files.clear();
  claims.clear();
  changes = [];
  files.set("/a.txt", Buffer.from("old"));
  expect((await post("/connect", { quick: {} })).status).toBe(200);
});

it("only searches the bytes of a file with view access", async () => {
  const search = { path: "/a.txt", hex: "6f6c64", text: "old", from: 0 };
  expect((await post("/findBytes", search)).status).not.toBe(403);
  level = "connect";
  expect((await post("/findBytes", search)).status).toBe(403);
  expect((await post("/search", { path: "/", query: "a" })).status).toBe(403);
  expect((await post("/follow", { path: "/a.txt" })).status).toBe(403);
});

it("refuses a save when someone else changed the file", async () => {
  const opened = await call("GET", "/readFile?sessionId=s1&path=/a.txt");
  files.set("/a.txt", Buffer.from("theirs"));
  const save = { path: "/a.txt", content: "mine" };
  const refused = await post("/writeFile", {
    ...save,
    expected: opened.body.version,
  });
  expect(refused).toMatchObject({ status: 409, body: { conflict: true } });
  expect(files.get("/a.txt")!.toString()).toBe("theirs");

  const saved = await post("/writeFile", {
    ...save,
    expected: refused.body.version,
  });
  expect(saved.status).toBe(200);
  expect(files.get("/a.txt")!.toString()).toBe("mine");
  // The next save goes on from this one, and without a version it always may.
  const again = { ...save, content: "more", expected: saved.body.version };
  expect((await post("/writeFile", again)).status).toBe(200);
  expect((await post("/writeFile", save)).status).toBe(200);
});

it("never makes a new file over an old one", async () => {
  const made = await post("/createFile", { path: "/", fileName: "a.txt" });
  expect(made.status).toBe(409);
  const form = new FormData();
  for (const [name, value] of [
    ["sessionId", "s1"],
    ["path", "/"],
    ["overwrite", "false"],
  ]) {
    form.append(name, value);
  }
  form.append("file", new Blob(["new"]), "a.txt");
  const sent = await fetch(`${base}/uploadFileStream`, {
    method: "POST",
    body: form,
  });
  expect(sent.status).toBe(409);
  expect(files.get("/a.txt")!.toString()).toBe("old");
});

it("never touches the top folder or a path that leaves it", async () => {
  for (const path of ["/", "//", "", "/..", "/a/../..", "/a/.", "a.txt"]) {
    const gone = await call("DELETE", "/deleteItem", {
      sessionId: "s1",
      path,
      isDirectory: true,
    });
    expect([path, gone.status]).toEqual([path, 400]);
    const moved = await call("PUT", "/moveItem", {
      sessionId: "s1",
      oldPath: path,
      newPath: "/b",
    });
    expect([path, moved.status]).toEqual([path, 400]);
  }
  const some = await post("/deleteItems", {
    paths: ["/", "/ok/", "/x/.."],
    directories: ["/", "/ok/", "/x/.."],
  });
  expect(some.body.results).toEqual([
    { path: "/", error: "This path cannot be deleted" },
    { path: "/ok/" },
    { path: "/x/..", error: "This path cannot be deleted" },
  ]);
  const inside = { sessionId: "s1", oldPath: "/a", newPath: "/a/b" };
  expect((await call("PUT", "/moveItem", inside)).status).toBe(422);
  const named = { sessionId: "s1", oldPath: "/a", newName: "../b" };
  expect((await call("PUT", "/renameItem", named)).status).toBe(400);
  expect(changes).toEqual(["remove /ok"]);
});

it("fails a download the server cut short, and drops what is too much", async () => {
  const get = () =>
    fetch(`${base}/downloadFileStream?sessionId=s1&path=/a.txt`).then((r) =>
      r.text(),
    );
  expect(await get()).toBe("old");
  claims.set("/a.txt", 5);
  await expect(get()).rejects.toThrow();
  claims.set("/a.txt", 2);
  expect(await get()).toBe("ol");
  // The session goes on after all of that.
  expect((await post("/keepalive")).status).toBe(200);
});

it("sends the whole file when a range asks for one without a size", async () => {
  claims.set("/a.txt", 0);
  const whole = await fetch(
    `${base}/downloadFileStream?sessionId=s1&path=/a.txt`,
    { headers: { range: "bytes=2-" } },
  );
  expect([whole.status, await whole.text()]).toEqual([200, "old"]);
});

it("stops a cancelled upload and keeps the session", async () => {
  uploadBroke = null;
  const { port } = server.address() as AddressInfo;
  const socket = net.connect(port, "127.0.0.1");
  const part = (name: string, value: string) =>
    `--x\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
  socket.write(
    "POST /box/uploadFileStream HTTP/1.1\r\nHost: x\r\n" +
      "Content-Type: multipart/form-data; boundary=x\r\n" +
      "Content-Length: 100000\r\n\r\n" +
      part("sessionId", "s1") +
      part("path", "/") +
      '--x\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n' +
      "half".repeat(1000),
  );
  await expect.poll(() => uploadBroke !== null).toBe(true);
  socket.destroy();
  expect(await uploadBroke).toBeInstanceOf(Error);
  expect(files.get("/a.txt")!.toString()).toBe("old");
  expect((await post("/keepalive")).status).toBe(200);
});

it("gives two people with the same session id their own session", async () => {
  actor = "user-2";
  expect((await post("/keepalive")).status).toBe(400);
  await post("/connect", { quick: {} });
  await post("/disconnect");
  actor = "user-1";
  // One closes theirs, the other one stays open.
  expect((await post("/keepalive")).status).toBe(200);
});

it("drops a session whose server went away", async () => {
  hangUp();
  const status = await call("GET", "/status?sessionId=s1");
  expect(status.body.connected).toBe(false);
  expect((await post("/keepalive")).status).toBe(400);
});
