import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { startServer, type TestServer } from "./helpers.js";

// Background work runs as jobs; core's host check and job history need no
// database here.
vi.mock("../../../utils/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ canAccessHost: async () => ({ hasAccess: true }) }),
  },
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentOperationRepository: () => ({
    insertRun: async () => {},
    updateRunFrom: async () => true,
  }),
}));

let ssh: LocalSshServer;
let server: TestServer;
let root: string;
const S = "ops";

function dir(name: string) {
  const full = path.join(root, name);
  fs.mkdirSync(full, { recursive: true });
  return full;
}

const q = (p: string) => encodeURIComponent(p);

async function until<T>(check: () => Promise<T | undefined>, ms = 20_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "fm-ops-"));
  ssh = await startLocalSshServer(root, {
    privateTmp: dir("tmp"),
  });
  server = await startServer({
    sshHosts: [
      {
        id: 1,
        ip: "127.0.0.1",
        port: ssh.port,
        username: "tester",
        userId: "user-1",
        authType: "password",
        password: "secret",
      },
    ],
  });
  const res = await server.request("POST", "/connect", {
    body: {
      sessionId: S,
      hostId: 1,
      ip: "127.0.0.1",
      port: ssh.port,
      username: "tester",
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
});

afterAll(async () => {
  await server.request("POST", "/disconnect", { body: { sessionId: S } });
  await server.close();
  await ssh.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("file manager operations on a live host", { timeout: 30_000 }, () => {
  it("keeps the session alive and takes a sudo password", async () => {
    const alive = await server.request("POST", "/keepalive", {
      body: { sessionId: S },
    });
    expect(alive.status).toBe(200);
    const sudo = await server.request("POST", "/sudo-password", {
      body: { sessionId: S, password: "pw" },
    });
    expect(sudo.status).toBeLessThan(500);
  });

  it("resolves paths and symlinks", async () => {
    const base = dir("links");
    fs.writeFileSync(path.join(base, "target.txt"), "t");
    fs.symlinkSync(path.join(base, "target.txt"), path.join(base, "link"));
    fs.symlinkSync(base, path.join(base, "dirlink"));

    const file = await server.request(
      "GET",
      `/identifySymlink?sessionId=${S}&path=${q(path.join(base, "link"))}`,
    );
    expect(file.status, JSON.stringify(file.body)).toBe(200);
    const folder = await server.request(
      "GET",
      `/identifySymlink?sessionId=${S}&path=${q(path.join(base, "dirlink"))}`,
    );
    expect(folder.status).toBe(200);

    const resolved = await server.request(
      "GET",
      `/resolvePath?sessionId=${S}&path=${q("~")}`,
    );
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
    const home = fs.realpathSync(root);
    expect(resolved.body).toEqual({ resolvedPath: home });
    const below = await server.request(
      "GET",
      `/resolvePath?sessionId=${S}&path=${q("~/links")}`,
    );
    expect(below.body).toEqual({ resolvedPath: `${home}/links` });
    const variable = await server.request(
      "GET",
      `/resolvePath?sessionId=${S}&path=${q("${HOME}/a b")}`,
    );
    expect(variable.body).toEqual({ resolvedPath: `${root}/a b` });
    const literal = await server.request(
      "GET",
      `/resolvePath?sessionId=${S}&path=${q("/x/$(id)")}`,
    );
    expect(literal.body).toEqual({ resolvedPath: "/x/$(id)" });
    const plain = await server.request(
      "GET",
      `/resolvePath?sessionId=${S}&path=${q(base + "/../links")}`,
    );
    expect(plain.status).toBeLessThan(500);
  });

  it("reports properties and folder sizes", async () => {
    const base = dir("props");
    fs.writeFileSync(path.join(base, "a.bin"), Buffer.alloc(2048));
    fs.mkdirSync(path.join(base, "inner"));
    fs.writeFileSync(path.join(base, "inner", "b.bin"), Buffer.alloc(4096));

    const props = await server.request("POST", "/properties", {
      body: { sessionId: S, path: path.join(base, "a.bin") },
    });
    expect(props.status, JSON.stringify(props.body)).toBe(200);
    const folderProps = await server.request("POST", "/properties", {
      body: { sessionId: S, path: base },
    });
    expect(folderProps.status).toBe(200);

    const sizes = await server.request("POST", "/dirSizes", {
      body: { sessionId: S, paths: [base, path.join(base, "inner")] },
    });
    expect(sizes.status, JSON.stringify(sizes.body)).toBe(200);
  });

  it("copies an item and changes permissions", async () => {
    const base = dir("copy");
    fs.writeFileSync(path.join(base, "c.txt"), "copy me");
    const target = dir("copy-to");

    const copied = await server.request("POST", "/copyItem", {
      body: {
        sessionId: S,
        sourcePath: path.join(base, "c.txt"),
        targetDir: target,
        hostId: 1,
      },
    });
    expect(copied.status, JSON.stringify(copied.body)).toBe(200);
    const made = fs.readdirSync(target);
    expect(made).toEqual([expect.stringMatching(/^c\.txt_copy_/)]);

    const again = await server.request("POST", "/copyItem", {
      body: {
        sessionId: S,
        sourcePath: path.join(base, "c.txt"),
        targetDir: target,
        hostId: 1,
        targetName: "c.txt",
      },
    });
    expect(again.status, JSON.stringify(again.body)).toBe(200);

    const chmod = await server.request("POST", "/changePermissions", {
      body: {
        sessionId: S,
        path: path.join(target, "c.txt"),
        permissions: "600",
      },
    });
    expect(chmod.status, JSON.stringify(chmod.body)).toBe(200);
    expect(fs.statSync(path.join(target, "c.txt")).mode & 0o777).toBe(0o600);
  });

  it("runs a script", async () => {
    const script = path.join(dir("exec"), "hello.sh");
    fs.writeFileSync(script, "#!/bin/sh\necho hi\n", { mode: 0o755 });
    const ran = await server.request("POST", "/executeFile", {
      body: { sessionId: S, filePath: script },
    });
    expect(ran.status, JSON.stringify(ran.body)).toBe(200);
  });

  it("copies and moves items on the same host", async () => {
    const from = dir("same-from");
    fs.writeFileSync(path.join(from, "one.txt"), "1");
    fs.writeFileSync(path.join(from, "two.txt"), "2");
    const to = dir("same-to");

    const copied = await server.request("POST", "/transferItems", {
      body: {
        sessionId: S,
        operation: "copy",
        directory: to,
        items: [
          {
            source: path.join(from, "one.txt"),
            name: "one.txt",
            overwrite: false,
          },
        ],
      },
    });
    expect(copied.status, JSON.stringify(copied.body)).toBe(200);
    expect(fs.existsSync(path.join(to, "one.txt"))).toBe(true);

    const moved = await server.request("POST", "/transferItems", {
      body: {
        sessionId: S,
        operation: "move",
        directory: to,
        items: [
          {
            source: path.join(from, "two.txt"),
            name: "two.txt",
            overwrite: true,
          },
        ],
      },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(fs.existsSync(path.join(from, "two.txt"))).toBe(false);
  });

  it("compresses and extracts", async () => {
    const base = dir("zip");
    fs.writeFileSync(path.join(base, "z.txt"), "zipped");
    for (const format of ["tar.gz", "tar"]) {
      const res = await server.request("POST", "/compressFiles", {
        body: {
          sessionId: S,
          paths: [path.join(base, "z.txt")],
          archiveName: `out.${format}`,
          format,
        },
      });
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(500);
    }
    expect(fs.existsSync(path.join(base, "out.tar.gz"))).toBe(true);

    const out = dir("unzip");
    const extracted = await server.request("POST", "/extractArchive", {
      body: {
        sessionId: S,
        archivePath: path.join(base, "out.tar.gz"),
        extractPath: out,
      },
    });
    expect(extracted.status, JSON.stringify(extracted.body)).toBe(200);
    expect(fs.readFileSync(path.join(out, "z.txt"), "utf8")).toBe("zipped");

    const out2 = dir("unzip-job");
    const started = await server.request("POST", "/extractArchive/start", {
      body: {
        sessionId: S,
        archivePath: path.join(base, "out.tar.gz"),
        extractPath: out2,
      },
    });
    expect(started.status, JSON.stringify(started.body)).toBe(202);
    const id = started.body.operationId;
    const final = await until(async () => {
      const res = await server.request(
        "GET",
        `/extractArchive/status/${id}?sessionId=${S}`,
      );
      return res.body?.status && res.body.status !== "running"
        ? res.body
        : undefined;
    });
    expect(final.status, JSON.stringify(final)).not.toBe("running");
  });

  it("uploads in one go, in chunks and as a stream", async () => {
    const base = dir("up");
    const one = await server.request("POST", "/uploadFile", {
      body: {
        sessionId: S,
        path: base,
        fileName: "one.txt",
        content: Buffer.from("hello").toString("base64"),
      },
    });
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(fs.readFileSync(path.join(base, "one.txt"), "utf8")).toBe("hello");

    const data = Buffer.from("abcdefghij");
    for (const [offset, part] of [
      [0, data.subarray(0, 5)],
      [5, data.subarray(5)],
    ] as const) {
      const res = await fetch(
        `${server.baseUrl}/uploadFileChunk?sessionId=${S}&path=${q(base)}&fileName=chunk.bin&offset=${offset}&totalSize=${data.length}`,
        {
          method: "POST",
          headers: {
            "x-test-user": "user-1",
            "content-type": "application/octet-stream",
          },
          body: part,
        },
      );
      expect(res.status, await res.clone().text()).toBe(200);
    }
    expect(fs.readFileSync(path.join(base, "chunk.bin")).equals(data)).toBe(
      true,
    );

    const form = new FormData();
    form.append("sessionId", S);
    form.append("path", base);
    form.append("file", new Blob(["streamed"]), "stream.txt");
    const streamed = await fetch(`${server.baseUrl}/uploadFileStream`, {
      method: "POST",
      headers: { "x-test-user": "user-1" },
      body: form,
    });
    expect(streamed.status, await streamed.clone().text()).toBe(200);
    expect(fs.readFileSync(path.join(base, "stream.txt"), "utf8")).toBe(
      "streamed",
    );
  });

  it("downloads files and folders", async () => {
    const base = dir("down");
    fs.writeFileSync(path.join(base, "d.txt"), "download me");
    const file = await server.request("POST", "/downloadFile", {
      body: { sessionId: S, path: path.join(base, "d.txt"), hostId: 1 },
    });
    expect(file.status, JSON.stringify(file.body)).toBe(200);

    const check = await server.request("POST", "/downloadCheck", {
      body: { sessionId: S, path: path.join(base, "d.txt") },
    });
    expect(check.status).toBeLessThan(500);

    const stream = await fetch(
      `${server.baseUrl}/downloadFileStream?sessionId=${S}&path=${q(path.join(base, "d.txt"))}`,
      { headers: { "x-test-user": "user-1" } },
    );
    expect(stream.status).toBe(200);
    expect(await stream.text()).toBe("download me");

    const folderCheck = await server.request("POST", "/downloadFolderCheck", {
      body: { sessionId: S, path: base },
    });
    expect(folderCheck.status).toBeLessThan(500);
    const folder = await fetch(
      `${server.baseUrl}/downloadFolderStream?sessionId=${S}&path=${q(base)}`,
      { headers: { "x-test-user": "user-1" } },
    );
    expect(folder.status).toBeLessThan(500);
    await folder.arrayBuffer();
  });

  it("moves items to the trash and back", async () => {
    const base = dir("trash-me");
    fs.writeFileSync(path.join(base, "t1.txt"), "1");
    fs.writeFileSync(path.join(base, "t2.txt"), "2");
    fs.mkdirSync(path.join(base, "sub"));

    const one = await server.request("DELETE", "/deleteItem", {
      body: {
        sessionId: S,
        path: path.join(base, "t1.txt"),
        isDirectory: false,
      },
    });
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(fs.existsSync(path.join(base, "t1.txt"))).toBe(false);

    const many = await server.request("POST", "/deleteItems", {
      body: {
        sessionId: S,
        paths: [path.join(base, "t2.txt"), path.join(base, "sub")],
        directories: [path.join(base, "sub")],
      },
    });
    expect(many.status, JSON.stringify(many.body)).toBe(200);

    const list = await server.request("GET", `/trash?sessionId=${S}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const items = list.body.items as Array<{ id: string; name?: string }>;
    expect(items.length).toBeGreaterThan(0);

    const restored = await server.request(
      "POST",
      `/trash/${encodeURIComponent(items[0].id)}/restore`,
      { body: { sessionId: S } },
    );
    expect(restored.status, JSON.stringify(restored.body)).toBeLessThan(500);

    if (items[1]) {
      const gone = await server.request(
        "DELETE",
        `/trash/${encodeURIComponent(items[1].id)}`,
        { body: { sessionId: S } },
      );
      expect(gone.status).toBeLessThan(500);
    }
    const retention = await server.request("PUT", "/trash-retention", {
      body: { sessionId: S, retentionDays: 14 },
    });
    expect(retention.status).toBeLessThan(500);

    const emptied = await server.request("DELETE", "/trash", {
      body: { sessionId: S },
    });
    expect(emptied.status, JSON.stringify(emptied.body)).toBeLessThan(500);
  });

  it("deletes a big batch in the background and can stop it", async () => {
    const base = dir("bulk");
    const paths = [];
    for (let i = 0; i < 20; i++) {
      const p = path.join(base, `f${i}.txt`);
      fs.writeFileSync(p, String(i));
      paths.push(p);
    }
    const res = await server.request("POST", "/deleteItems", {
      body: { sessionId: S, paths, background: true, permanent: true },
    });
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(500);
    const cancel = await server.request("POST", "/deleteItems/cancel", {
      body: { sessionId: S },
    });
    expect(cancel.status).toBeLessThan(500);
  });

  it("refuses bad input", async () => {
    for (const [method, route, body] of [
      ["POST", "/createFolder", { sessionId: S }],
      ["POST", "/createFile", { sessionId: "nope", path: root, fileName: "x" }],
      ["PUT", "/renameItem", { sessionId: S, oldPath: root, newName: "a/b" }],
      ["PUT", "/moveItem", { sessionId: S }],
      ["POST", "/copyItem", { sessionId: S }],
      [
        "POST",
        "/changePermissions",
        { sessionId: S, path: root, permissions: "999" },
      ],
      ["POST", "/compressFiles", { sessionId: S }],
      ["POST", "/extractArchive", { sessionId: S }],
      ["POST", "/transferItems", { sessionId: S, operation: "zap" }],
      ["POST", "/deleteItems", { sessionId: S, paths: [] }],
      ["POST", "/writeFile", { sessionId: S }],
      ["POST", "/uploadFile", { sessionId: S }],
    ] as const) {
      const res = await server.request(method, route, { body });
      expect(
        res.status,
        `${route} ${JSON.stringify(res.body)}`,
      ).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
    const other = await server.request(
      "GET",
      `/listFiles?sessionId=${S}&path=${q(root)}`,
      { user: "user-2" },
    );
    expect(other.status).toBe(403);
    const missing = await server.request(
      "GET",
      `/readFile?sessionId=${S}&path=${q(path.join(root, "missing.txt"))}`,
    );
    expect(missing.status).toBeGreaterThanOrEqual(400);
  });
});
