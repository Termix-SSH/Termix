import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { startServer, type TestServer } from "./helpers.js";

let ssh: LocalSshServer;
let server: TestServer;
let root: string;

const host = (id: number) => ({
  id,
  ip: "127.0.0.1",
  port: ssh.port,
  username: "tester",
  userId: "user-1",
  authType: "password",
  password: "secret",
});

async function connect(sessionId: string, hostId = 1) {
  return server.request("POST", "/connect", {
    body: {
      sessionId,
      hostId,
      ip: "127.0.0.1",
      port: ssh.port,
      username: "tester",
    },
  });
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "fm-live-"));
  ssh = await startLocalSshServer(root);
  server = await startServer({ sshHosts: [host(1), host(2)] });
  const first = await connect("s1");
  expect(first.status, JSON.stringify(first.body)).toBe(200);
});

afterAll(async () => {
  await server.request("POST", "/disconnect", { body: { sessionId: "s1" } });
  await server.close();
  await ssh.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("a live file manager session", () => {
  it("reports the session as connected", async () => {
    const status = await server.request("GET", "/status?sessionId=s1");
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ connected: true });
  });

  it("lists a folder", async () => {
    fs.writeFileSync(path.join(root, "a.txt"), "hello");
    fs.mkdirSync(path.join(root, "sub"));
    const list = await server.request(
      "GET",
      `/listFiles?sessionId=s1&path=${encodeURIComponent(root)}`,
    );
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const names = (list.body.files ?? list.body).map(
      (f: { name: string }) => f.name,
    );
    expect(names).toEqual(expect.arrayContaining(["a.txt", "sub"]));
  });

  it("reads and writes a file", async () => {
    const file = path.join(root, "note.txt");
    fs.writeFileSync(file, "first");
    const read = await server.request(
      "GET",
      `/readFile?sessionId=s1&path=${encodeURIComponent(file)}`,
    );
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(read.body.content).toBe("first");

    const write = await server.request("POST", "/writeFile", {
      body: { sessionId: "s1", path: file, content: "second" },
    });
    expect(write.status, JSON.stringify(write.body)).toBe(200);
    expect(fs.readFileSync(file, "utf8")).toBe("second");
  });

  it("creates, renames, moves and deletes", async () => {
    const made = await server.request("POST", "/createFolder", {
      body: { sessionId: "s1", path: root, folderName: "made" },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(fs.statSync(path.join(root, "made")).isDirectory()).toBe(true);

    const file = await server.request("POST", "/createFile", {
      body: {
        sessionId: "s1",
        path: path.join(root, "made"),
        fileName: "x.md",
      },
    });
    expect(file.status, JSON.stringify(file.body)).toBe(200);

    const renamed = await server.request("PUT", "/renameItem", {
      body: {
        sessionId: "s1",
        oldPath: path.join(root, "made", "x.md"),
        newName: "y.md",
      },
    });
    expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
    expect(fs.existsSync(path.join(root, "made", "y.md"))).toBe(true);

    const moved = await server.request("PUT", "/moveItem", {
      body: {
        sessionId: "s1",
        oldPath: path.join(root, "made", "y.md"),
        newPath: path.join(root, "y.md"),
      },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(fs.existsSync(path.join(root, "y.md"))).toBe(true);

    const deleted = await server.request("DELETE", "/deleteItem", {
      body: {
        sessionId: "s1",
        path: path.join(root, "y.md"),
        isDirectory: false,
        permanent: true,
      },
    });
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    expect(fs.existsSync(path.join(root, "y.md"))).toBe(false);
  });
});
