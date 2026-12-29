/**
 * Uploads in chunks through the routes, against a real SSH server: cut at
 * every point, restarted, sent from two windows and misused.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { startServer, type TestServer } from "./helpers.js";

vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ canAccessHost: async () => ({ hasAccess: true }) }),
  },
}));

const S = "uploads";
const MB = 1024 * 1024;
const MODIFIED = Date.UTC(2024, 1, 3, 4, 5, 6);

let ssh: LocalSshServer;
let server: TestServer;
let root: string;
let dir: string;
let turn = 0;

const sshHosts = () => [
  {
    id: 1,
    ip: "127.0.0.1",
    port: ssh.port,
    username: "tester",
    userId: "user-1",
    authType: "password" as const,
    password: "secret",
  },
];

async function connect(sessionId = S, user = "user-1") {
  const res = await server.request("POST", "/connect", {
    user,
    body: {
      sessionId,
      hostId: 1,
      ip: "127.0.0.1",
      port: ssh.port,
      username: "tester",
      userProvidedPassword: "secret",
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

const data = (size: number) => crypto.randomBytes(size);

function start(
  file: Buffer,
  more: Record<string, unknown> = {},
  user?: string,
) {
  return server.request("POST", "/uploads/start", {
    user,
    body: {
      sessionId: S,
      directory: dir,
      name: "big.bin",
      size: file.length,
      modified: MODIFIED,
      fingerprint: "fingerprint-1",
      ...more,
    },
  });
}

/** Sends a chunk. `stopAfter` cuts the connection after that many bytes. */
function put(
  id: string,
  query: Record<string, string | number>,
  body: Buffer,
  { user = "user-1", stopAfter }: { user?: string; stopAfter?: number } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const params = new URLSearchParams({ sessionId: S });
  for (const [key, value] of Object.entries(query))
    params.set(key, String(value));
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${server.baseUrl}/uploads/${id}/chunk?${params}`,
      {
        method: "PUT",
        headers: {
          "x-test-user": user,
          "content-type": "application/octet-stream",
          "content-length": body.length,
        },
      },
      (res) => {
        let text = "";
        res.on("data", (part) => (text += part));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body: text ? JSON.parse(text) : {},
          }),
        );
      },
    );
    if (stopAfter === undefined) {
      req.on("error", reject);
      req.end(body);
    } else {
      req.on("error", () => resolve({ status: 0, body: {} }));
      req.write(body.subarray(0, stopAfter), () =>
        setTimeout(() => req.destroy(), 150),
      );
    }
  });
}

const finish = (id: string, lease: string, more = {}) =>
  server.request("POST", `/uploads/${id}/finish`, {
    body: { sessionId: S, lease, ...more },
  });

const parts = () =>
  fs.readdirSync(dir).filter((name) => name.endsWith(".termix-part"));

/** Sends whatever the server says is missing, chunk by chunk. */
async function sendRest(file: Buffer, chunk = MB) {
  const { body } = await start(file, { overwrite: true });
  let offset = body.offset as number;
  while (offset < file.length) {
    const piece = file.subarray(offset, offset + chunk);
    const res = await put(body.id, { lease: body.lease, offset }, piece);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    offset = res.body.offset as number;
  }
  return finish(body.id, body.lease, { overwrite: true });
}

beforeAll(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fm-up-")));
  ssh = await startLocalSshServer(root);
  server = await startServer({ sshHosts: sshHosts() });
  await connect();
});

beforeEach(() => {
  dir = path.join(root, `case-${++turn}`);
  fs.mkdirSync(dir);
});

afterEach(() => vi.useRealTimers());

afterAll(async () => {
  await server.request("POST", "/disconnect", { body: { sessionId: S } });
  await server.close();
  await ssh.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")(
  "uploads in chunks",
  { timeout: 30_000 },
  () => {
    it("puts chunks that arrive in any order together and keeps the time", async () => {
      const file = data(5 * MB + 123);
      const { body: up } = await start(file);
      expect(up).toMatchObject({ resumable: true, offset: 0, received: [] });
      expect(up.chunkBytes).toBe(8 * MB);
      await Promise.all(
        [4, 1, 3, 5, 0, 2].map((n) =>
          put(
            up.id,
            { lease: up.lease, offset: n * MB },
            file.subarray(n * MB, (n + 1) * MB),
          ).then((res) => expect(res.status).toBe(200)),
        ),
      );
      // Nothing has the real name before the end.
      expect(fs.existsSync(`${dir}/big.bin`)).toBe(false);
      expect(parts()).toHaveLength(1);
      const done = await finish(up.id, up.lease);
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(fs.readFileSync(`${dir}/big.bin`).equals(file)).toBe(true);
      expect(fs.statSync(`${dir}/big.bin`).mtimeMs).toBe(MODIFIED);
      expect(parts()).toHaveLength(0);
    });

    it.each([
      ["before the first byte", 0, 0],
      ["inside the first chunk", 0, 300_000],
      ["inside a later chunk", 2, 300_000],
      ["at the end of a chunk", 1, MB - 1],
    ])("goes on after a cut %s", async (_name, whole, stopAfter) => {
      const file = data(3 * MB + 7);
      const { body: up } = await start(file);
      for (let n = 0; n < whole; n++) {
        await put(
          up.id,
          { lease: up.lease, offset: n * MB },
          file.subarray(n * MB, (n + 1) * MB),
        );
      }
      await put(
        up.id,
        { lease: up.lease, offset: whole * MB },
        file.subarray(whole * MB, (whole + 1) * MB),
        { stopAfter },
      );
      await vi.waitFor(async () => {
        const { body } = await start(file);
        expect(body.id).toBe(up.id);
        // What came before the cut counts, and nothing that didn't.
        expect(body.offset).toBeGreaterThanOrEqual(whole * MB);
        expect(body.offset).toBeLessThanOrEqual(whole * MB + stopAfter);
        if (stopAfter > 100_000)
          expect(body.offset).toBeGreaterThan(whole * MB);
      });
      expect((await sendRest(file)).status).toBe(200);
      expect(fs.readFileSync(`${dir}/big.bin`).equals(file)).toBe(true);
    });

    it("answers a second finish the same way", async () => {
      const file = data(MB);
      const { body } = await start(file);
      await put(body.id, { lease: body.lease, offset: 0 }, file);
      const first = await finish(body.id, body.lease);
      const second = await finish(body.id, body.lease);
      expect(first.status).toBe(200);
      expect(second.body).toEqual(first.body);
      const other = await server.request("POST", `/uploads/${body.id}/finish`, {
        user: "user-2",
        body: { sessionId: S, lease: body.lease },
      });
      expect(other.status).toBe(400);
    });

    it("goes on after the server restarted", async () => {
      const file = data(3 * MB);
      const { body: up } = await start(file);
      await put(
        up.id,
        { lease: up.lease, offset: MB },
        file.subarray(MB, 2 * MB),
      );
      await server.request("POST", "/disconnect", { body: { sessionId: S } });
      const { db } = server;
      await server.close(true);
      server = await startServer({ sshHosts: sshHosts(), db });
      await connect();

      // An old window learns that it must ask first.
      const old = await put(
        up.id,
        { lease: up.lease, offset: 0 },
        file.subarray(0, MB),
      );
      expect(old).toMatchObject({ status: 409, body: { code: "resume" } });
      const again = await start(file);
      expect(again.body).toMatchObject({
        id: up.id,
        offset: 0,
        received: [[MB, 2 * MB]],
      });
      expect((await sendRest(file)).status).toBe(200);
      expect(fs.readFileSync(`${dir}/big.bin`).equals(file)).toBe(true);
    });

    it("says so when the connection to the host is gone", async () => {
      const file = data(MB);
      const { body: up } = await start(file);
      await server.request("POST", "/disconnect", { body: { sessionId: S } });
      const res = await put(up.id, { lease: up.lease, offset: 0 }, file);
      expect(res).toMatchObject({ status: 400, body: { disconnected: true } });
      await connect();
      expect((await sendRest(file)).status).toBe(200);
    });

    it("starts over when the part file went away or got shorter", async () => {
      const file = data(2 * MB);
      const { body: up } = await start(file);
      await put(up.id, { lease: up.lease, offset: 0 }, file.subarray(0, MB));
      fs.truncateSync(`${dir}/${parts()[0]}`, 10);
      const shorter = await start(file);
      expect(shorter.body).toMatchObject({ id: up.id, offset: 0 });
      fs.rmSync(`${dir}/${parts()[0]}`);
      const gone = await start(file);
      expect(gone.body.id).not.toBe(up.id);
      expect(gone.body.offset).toBe(0);
      expect((await sendRest(file)).status).toBe(200);
      expect(fs.readFileSync(`${dir}/big.bin`).equals(file)).toBe(true);
    });

    it("lets only the window that asked last write", async () => {
      const file = data(2 * MB);
      const both = await Promise.all([start(file), start(file)]);
      expect(both[0].body.id).toBe(both[1].body.id);
      expect(parts()).toHaveLength(1);
      const [first, second] = both.map((res) => res.body);
      const answers = await Promise.all(
        [first, second].map((up) =>
          put(up.id, { lease: up.lease, offset: 0 }, file.subarray(0, MB)),
        ),
      );
      expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
      expect(answers.find((res) => res.status === 409)!.body.code).toBe(
        "taken",
      );
      const loser = answers[0].status === 409 ? first : second;
      const end = await finish(loser.id, loser.lease);
      expect(end).toMatchObject({ status: 409, body: { code: "taken" } });
      expect((await sendRest(file)).status).toBe(200);
    });

    it("keeps a different file of the same name apart", async () => {
      const a = data(MB);
      const one = await start(a);
      const two = await start(a, { fingerprint: "fingerprint-2" });
      const three = await start(a, { modified: MODIFIED + 1000 });
      expect(new Set([one, two, three].map((res) => res.body.id)).size).toBe(3);
    });

    it("does not finish with bytes missing", async () => {
      const file = data(2 * MB);
      const { body: up } = await start(file);
      await put(up.id, { lease: up.lease, offset: MB }, file.subarray(MB));
      const res = await finish(up.id, up.lease);
      expect(res).toMatchObject({ status: 409, body: { code: "resume" } });
      expect(fs.existsSync(`${dir}/big.bin`)).toBe(false);
    });

    it("asks before it replaces a file and keeps its mode", async () => {
      fs.writeFileSync(`${dir}/big.bin`, "old");
      fs.chmodSync(`${dir}/big.bin`, 0o640);
      const file = data(MB);
      expect(await start(file)).toMatchObject({
        status: 409,
        body: { code: "exists" },
      });
      const { body: up } = await start(file, { overwrite: true });
      await put(up.id, { lease: up.lease, offset: 0 }, file);
      expect(fs.readFileSync(`${dir}/big.bin`, "utf8")).toBe("old");
      expect(await finish(up.id, up.lease)).toMatchObject({
        status: 409,
        body: { code: "exists" },
      });
      const done = await finish(up.id, up.lease, { overwrite: true });
      expect(done.status).toBe(200);
      expect(fs.readFileSync(`${dir}/big.bin`).equals(file)).toBe(true);
      expect(fs.statSync(`${dir}/big.bin`).mode & 0o777).toBe(0o640);
    });

    it("notices a file that took the name while it ran", async () => {
      const file = data(MB);
      const { body: up } = await start(file);
      await put(up.id, { lease: up.lease, offset: 0 }, file);
      fs.writeFileSync(`${dir}/big.bin`, "someone else");
      expect(await finish(up.id, up.lease)).toMatchObject({
        status: 409,
        body: { code: "exists" },
      });
      expect(fs.readFileSync(`${dir}/big.bin`, "utf8")).toBe("someone else");
    });

    it("replaces the file behind a link, not the link", async () => {
      fs.mkdirSync(`${dir}/real`);
      fs.writeFileSync(`${dir}/real/file`, "old");
      fs.symlinkSync(`${dir}/real/file`, `${dir}/big.bin`);
      const file = data(MB);
      const { body: up } = await start(file, { overwrite: true });
      await put(up.id, { lease: up.lease, offset: 0 }, file);
      expect((await finish(up.id, up.lease, { overwrite: true })).status).toBe(
        200,
      );
      expect(fs.lstatSync(`${dir}/big.bin`).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(`${dir}/real/file`).equals(file)).toBe(true);
    });

    it("lists what is not complete and deletes it with its part file", async () => {
      const file = data(3 * MB);
      const { body: up } = await start(file);
      await put(
        up.id,
        { lease: up.lease, offset: MB },
        file.subarray(MB, 2 * MB),
      );
      const list = await server.request("GET", `/uploads?sessionId=${S}`);
      const mine = list.body.uploads.find(
        (item: { id: string }) => item.id === up.id,
      );
      expect(mine).toMatchObject({
        directory: dir,
        name: "big.bin",
        size: file.length,
        sent: MB,
      });
      expect(JSON.stringify(list.body)).not.toContain("termix-part");
      const gone = await server.request(
        "DELETE",
        `/uploads/${up.id}?sessionId=${S}`,
      );
      expect(gone.status).toBe(200);
      expect(parts()).toHaveLength(0);
      expect(
        (await put(up.id, { lease: up.lease, offset: 0 }, file)).status,
      ).toBe(404);
    });

    it("clears uploads nobody came back to for a day", async () => {
      const file = data(MB);
      vi.useFakeTimers({
        toFake: ["Date"],
        now: Date.now() - 25 * 60 * 60_000,
      });
      const { body: up } = await start(file);
      const { body: back } = await start(file, { name: "back.bin" });
      vi.useRealTimers();
      const { body: fresh } = await start(file, { name: "new.bin" });
      // Going on with an old one keeps it.
      expect((await start(file, { name: "back.bin" })).body.id).toBe(back.id);
      const list = await server.request("GET", `/uploads?sessionId=${S}`);
      const ids = list.body.uploads.map((item: { id: string }) => item.id);
      expect(ids).toContain(fresh.id);
      expect(ids).toContain(back.id);
      expect(ids).not.toContain(up.id);
      expect(parts()).toHaveLength(2);
    });

    it("answers two finishes at once the same way", async () => {
      const file = data(MB);
      fs.writeFileSync(`${dir}/big.bin`, "old");
      const { body: up } = await start(file, { overwrite: true });
      await put(up.id, { lease: up.lease, offset: 0 }, file);
      const both = await Promise.all(
        [1, 2].map(() => finish(up.id, up.lease, { overwrite: true })),
      );
      expect(both.map((res) => res.status)).toEqual([200, 200]);
      expect(fs.readFileSync(`${dir}/big.bin`).equals(file)).toBe(true);
      expect(fs.readdirSync(dir)).toEqual(["big.bin"]);
    });

    describe("whole uploads that ask for a temporary name", () => {
      const send = (content: string, more: Record<string, string> = {}) => {
        const form = new FormData();
        for (const [key, value] of Object.entries({
          sessionId: S,
          path: dir,
          atomic: "true",
          modified: String(MODIFIED),
          uploadRoot: dir,
          ...more,
        }))
          form.append(key, value);
        form.append("file", new Blob([content]), "sync.txt");
        return fetch(`${server.baseUrl}/uploadFileStream`, {
          method: "POST",
          headers: { "x-test-user": "user-1" },
          body: form,
        });
      };

      it("replaces the file in one step and keeps its mode and time", async () => {
        fs.writeFileSync(`${dir}/sync.txt`, "old");
        fs.chmodSync(`${dir}/sync.txt`, 0o600);
        const inode = fs.statSync(`${dir}/sync.txt`).ino;
        expect((await send("new")).status).toBe(200);
        const now = fs.statSync(`${dir}/sync.txt`);
        expect(fs.readFileSync(`${dir}/sync.txt`, "utf8")).toBe("new");
        expect(now.ino).not.toBe(inode);
        expect(now.mode & 0o777).toBe(0o600);
        expect(now.mtimeMs).toBe(MODIFIED);
        expect(parts()).toHaveLength(0);
      });

      it("leaves a file alone that may not be replaced", async () => {
        fs.writeFileSync(`${dir}/sync.txt`, "old");
        expect((await send("new", { overwrite: "false" })).status).toBe(409);
        expect(fs.readFileSync(`${dir}/sync.txt`, "utf8")).toBe("old");
        expect(fs.readdirSync(dir)).toEqual(["sync.txt"]);
      });

      it("sets the time without a temporary name too", async () => {
        expect((await send("new", { atomic: "" })).status).toBe(200);
        expect(fs.statSync(`${dir}/sync.txt`).mtimeMs).toBe(MODIFIED);
      });
    });

    describe("misuse", () => {
      it("refuses offsets and lengths that do not fit", async () => {
        const file = data(200);
        const { body: up } = await start(file, { size: 400 * MB });
        const at = (offset: string | number, body = file) =>
          put(up.id, { lease: up.lease, offset }, body);
        for (const offset of [
          -1,
          "",
          "abc",
          "1.5",
          "1e99",
          400 * MB - 100,
          // More than the window ahead of what is there.
          200 * MB,
          "9007199254740993",
        ]) {
          const res = await at(offset);
          expect(res.status, String(offset)).toBe(400);
          expect(res.body.code).toBe("offset");
        }
        expect((await at(0, data(17 * MB))).status).toBe(400);
        expect(fs.statSync(`${dir}/${parts()[0]}`).size).toBe(0);
      });

      it("hides another user's upload", async () => {
        const file = data(MB);
        const { body: up } = await start(file);
        await connect("theirs", "user-2");
        const theirs = { sessionId: "theirs" };
        expect(
          (
            await put(up.id, { ...theirs, lease: up.lease, offset: 0 }, file, {
              user: "user-2",
            })
          ).status,
        ).toBe(404);
        // Nor through the owner's own session.
        expect(
          (
            await put(up.id, { lease: up.lease, offset: 0 }, file, {
              user: "user-2",
            })
          ).status,
        ).toBe(400);
        for (const [method, route, body] of [
          ["POST", `/uploads/${up.id}/finish`, { ...theirs, lease: up.lease }],
          ["DELETE", `/uploads/${up.id}?sessionId=theirs`, undefined],
        ] as const) {
          const res = await server.request(method, route, {
            user: "user-2",
            body,
          });
          expect(res.status, route).toBe(404);
        }
        const list = await server.request("GET", "/uploads?sessionId=theirs", {
          user: "user-2",
        });
        expect(list.body.uploads).toEqual([]);
        await server.request("POST", "/disconnect", {
          user: "user-2",
          body: theirs,
        });
      });

      it("refuses paths and names that lead elsewhere", async () => {
        const file = data(10);
        for (const bad of [
          { name: "../x" },
          { name: ".." },
          { name: "a/b" },
          { name: "" },
          { name: "a\0b" },
          { name: ".x.0123456789ab.termix-part" },
          { directory: "relative" },
          { directory: `${dir}/../..` },
          { directory: `${dir}\0` },
          { size: 0 },
          { size: -5 },
          { size: 1.5 },
          { size: "10" },
          { fingerprint: "../../x" },
          { fingerprint: ["x"] },
        ]) {
          const res = await start(file, bad);
          expect(res.status, JSON.stringify(bad)).toBe(400);
        }
        expect(fs.readdirSync(dir)).toEqual([]);
      });

      it("does not follow links below the chosen folder", async () => {
        const outside = path.join(root, `outside-${turn}`);
        fs.mkdirSync(outside);
        fs.symlinkSync(outside, `${dir}/link`);
        const file = data(MB);
        const res = await start(file, {
          directory: `${dir}/link`,
          uploadRoot: dir,
        });
        expect(res).toMatchObject({ status: 400, body: { code: "refused" } });

        // Also when the link shows up while the upload runs.
        fs.mkdirSync(`${dir}/plain`);
        const { body: up } = await start(file, {
          directory: `${dir}/plain`,
          uploadRoot: dir,
        });
        await put(up.id, { lease: up.lease, offset: 0 }, file);
        const [part] = fs.readdirSync(`${dir}/plain`);
        fs.renameSync(`${dir}/plain/${part}`, `${outside}/${part}`);
        fs.rmdirSync(`${dir}/plain`);
        fs.symlinkSync(outside, `${dir}/plain`);
        const end = await finish(up.id, up.lease, { uploadRoot: dir });
        expect(end).toMatchObject({ status: 400, body: { code: "refused" } });
        expect(fs.existsSync(`${outside}/big.bin`)).toBe(false);
      });
    });
  },
);
