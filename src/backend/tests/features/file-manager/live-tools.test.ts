/**
 * Search, follow, folder permissions, links and checksums through the routes,
 * against a real SSH server whose commands run in a local sh.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { startServer, type TestServer } from "./helpers.js";
import type { SyncEntry } from "../../../../types/folder-sync.js";
import { jobs } from "../../../jobs/jobs.js";

vi.mock("../../../rbac/permission-manager.js", () => ({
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
const S = "tools";

function dir(name: string) {
  const full = path.join(root, name);
  fs.mkdirSync(full, { recursive: true });
  return full;
}

const post = (route: string, body: Record<string, unknown>) =>
  server.request("POST", route, { body: { sessionId: S, ...body } });

const mode = (file: string) => fs.lstatSync(file).mode & 0o777;

interface Event {
  kind: string;
  path?: string;
  line?: number;
  text?: string;
  data?: string;
}

/** Polls a task until it is done or enough says so. */
async function read(
  taskId: string,
  enough: (events: Event[]) => boolean = () => false,
) {
  const events: Event[] = [];
  let after = 0;
  const deadline = Date.now() + 20_000;
  for (;;) {
    const page = await server.request("POST", "/tasks/poll", {
      body: { taskId, after },
    });
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    events.push(...page.body.events);
    after = page.body.cursor;
    if (page.body.done || enough(events)) return { ...page.body, events };
    if (Date.now() > deadline) throw new Error("timed out");
  }
}

beforeAll(async () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fm-tools-")));
  ssh = await startLocalSshServer(root, { privateTmp: dir("tmp") });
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
  const res = await post("/connect", {
    hostId: 1,
    ip: "127.0.0.1",
    port: ssh.port,
    username: "tester",
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
});

afterAll(async () => {
  await post("/disconnect", {});
  await server.close();
  await ssh.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")(
  "file tools on a live host",
  { timeout: 30_000 },
  () => {
    it("searches names and contents", async () => {
      const base = dir("search");
      fs.mkdirSync(path.join(base, "deep er"), { recursive: true });
      fs.writeFileSync(
        path.join(base, "deep er", "a needle.log"),
        "one\nfind the Needle\n",
      );

      const names = await post("/search", {
        path: `${base}/`,
        query: "needle",
        mode: "names",
      });
      expect(names.status, JSON.stringify(names.body)).toBe(200);
      const found = await read(names.body.taskId);
      expect(found.events).toEqual([
        { kind: "file", path: path.join(base, "deep er", "a needle.log") },
      ]);

      const contents = await post("/search", {
        path: base,
        query: "needle",
        mode: "contents",
      });
      expect((await read(contents.body.taskId)).events).toEqual([
        {
          kind: "match",
          path: path.join(base, "deep er", "a needle.log"),
          line: 2,
          text: "find the Needle",
        },
      ]);
    });

    it("stops at the result cap", async () => {
      const base = dir("many");
      for (let i = 0; i < 1100; i++) {
        fs.writeFileSync(path.join(base, `hit-${i}`), "");
      }
      const started = await post("/search", {
        path: base,
        query: "hit",
        mode: "names",
      });
      const result = await read(started.body.taskId);
      expect(result.events).toHaveLength(1000);
      expect(result.truncated).toBe(true);
    });

    it("refuses bad searches and unknown tasks", async () => {
      for (const body of [
        { path: "relative", query: "a", mode: "names" },
        { path: "/proc", query: "a", mode: "names" },
        { path: root, query: "", mode: "names" },
        { path: root, query: "a", mode: "other" },
      ]) {
        expect((await post("/search", body)).status).toBe(400);
      }
      const poll = await server.request("POST", "/tasks/poll", {
        body: { taskId: "nope" },
      });
      expect(poll.status).toBe(404);
      const stop = await server.request("POST", "/tasks/stop", {
        body: { taskId: "nope" },
      });
      expect(stop.body).toEqual({ stopped: false });
    });

    it("follows a file through a rotation", async () => {
      const log = path.join(dir("follow"), "app.log");
      fs.writeFileSync(log, "first\n");
      const started = await post("/follow", { path: log });
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      const taskId = started.body.taskId;
      const text = (events: Event[]) => events.map((e) => e.data).join("");
      await read(taskId, (events) => text(events).includes("first"));

      fs.appendFileSync(log, "second\n");
      fs.renameSync(log, `${log}.1`);
      fs.writeFileSync(log, "after rotation\n");
      const page = await read(taskId, (events) =>
        text(events).includes("after rotation"),
      );
      expect(page.done).toBe(false);

      const stopped = await server.request("POST", "/tasks/stop", {
        body: { taskId },
      });
      expect(stopped.body).toEqual({ stopped: true });
    });

    it("lists a whole tree for a sync, links and all", async () => {
      const base = dir("sync tree");
      const odd = "it's $(touch hacked) `x`\nline";
      fs.mkdirSync(path.join(base, "src", "deep"), { recursive: true });
      fs.mkdirSync(path.join(base, "node_modules", "x"), { recursive: true });
      fs.writeFileSync(path.join(base, "src", odd), "12345");
      fs.utimesSync(path.join(base, "src", odd), 1000, 1000);
      fs.symlinkSync(root, path.join(base, "out"));
      const started = await post("/listTree", {
        path: `${base}/`,
        ignore: ["node_modules/"],
      });
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      const { events } = await read(started.body.taskId);
      expect(events.at(-1)).toMatchObject({ kind: "side", windows: false });
      const entries = events
        .flatMap((event) => (event as { entries?: SyncEntry[] }).entries ?? [])
        .sort((a, b) => (a.path < b.path ? -1 : 1));
      expect(entries).toMatchObject([
        { path: "node_modules", type: "folder", ignored: true },
        { path: "out", type: "link" },
        { path: "src", type: "folder" },
        { path: "src/deep", type: "folder" },
        { path: `src/${odd}`, type: "file", size: 5, modified: 1_000_000 },
      ]);
    });

    it("fails for a folder that is not there", async () => {
      const started = await post("/listTree", { path: path.join(root, "no") });
      const page = await read(started.body.taskId);
      expect(page.error).toBeTruthy();
      expect(page.events).toEqual([]);
    });

    it("hashes names a shell would trip over", async () => {
      const base = dir("sync hash");
      const names = ["plain", "-n", "a'b", "$(touch hacked)", "two\nlines"];
      const files = names.map((name) => {
        const file = path.join(base, name);
        fs.writeFileSync(file, name);
        return file;
      });
      const started = await post("/hashFiles", {
        paths: [...files, path.join(base, "none"), base],
      });
      expect(started.status, JSON.stringify(started.body)).toBe(200);
      const { events } = await read(started.body.taskId);
      expect(events).toEqual([
        ...names.map((name, index) => ({
          kind: "hash",
          index,
          hash: crypto.createHash("sha256").update(name).digest("hex"),
        })),
        { kind: "hash", index: names.length, hash: null },
        { kind: "hash", index: names.length + 1, hash: null },
      ]);
      expect(fs.readdirSync(base).sort()).toEqual([...names].sort());
    });

    it("refuses bad sync requests", async () => {
      for (const body of [
        {},
        { path: "relative" },
        { path: "/a\0b" },
        { path: root, ignore: "x" },
        { path: root, ignore: ["!x"] },
        { path: root, ignore: Array(201).fill("x") },
        { path: root, ignore: [1] },
      ]) {
        expect((await post("/listTree", body)).status).toBe(400);
      }
      for (const paths of [
        undefined,
        [],
        "x",
        ["relative"],
        [1],
        Array(501).fill("/a"),
      ]) {
        expect((await post("/hashFiles", { paths })).status).toBe(400);
      }
      for (const route of ["/listTree", "/hashFiles"]) {
        const other = await server.request("POST", route, {
          user: "user-2",
          body: { sessionId: S, path: root, paths: [root] },
        });
        expect(other.status).toBeGreaterThanOrEqual(400);
      }
    });

    it("says why a file cannot be followed", async () => {
      const started = await post("/follow", {
        path: path.join(root, "no such file"),
      });
      expect((await read(started.body.taskId)).error).toBe("missing");
    });

    it("changes a folder and everything in it, staying inside", async () => {
      const outside = dir("outside");
      const secret = path.join(outside, "keep");
      fs.writeFileSync(secret, "k");
      fs.chmodSync(secret, 0o600);
      fs.chmodSync(outside, 0o700);

      const base = dir("tree");
      const sub = path.join(base, "-sub dir");
      fs.mkdirSync(sub);
      const plain = path.join(sub, "plain\nfile");
      const program = path.join(base, "run.sh");
      fs.writeFileSync(plain, "p");
      fs.writeFileSync(program, "r");
      fs.chmodSync(plain, 0o600);
      fs.chmodSync(program, 0o700);
      fs.chmodSync(sub, 0o700);
      fs.symlinkSync(outside, path.join(base, "out"));
      fs.symlinkSync(secret, path.join(base, "secret link"));

      const counted = await post("/treeCount", { path: base });
      expect(counted.body).toEqual({ folders: 2, files: 2, links: 2 });

      const changed = await post("/changeTree", {
        path: base,
        recursive: true,
        items: "both",
        mode: "755",
        smartExecute: true,
        total: 4,
      });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(changed.body).toMatchObject({ changed: 4, failed: 0 });
      expect([mode(base), mode(sub), mode(plain), mode(program)]).toEqual([
        0o755, 0o755, 0o644, 0o755,
      ]);
      expect([mode(outside), mode(secret)]).toEqual([0o700, 0o600]);

      // Folders only, closing them: the inside is reached first.
      const closed = await post("/changeTree", {
        path: base,
        recursive: true,
        items: "folders",
        mode: "600",
      });
      expect(closed.body.failed).toBe(0);
      expect(mode(base)).toBe(0o600);
      fs.chmodSync(base, 0o755);
      expect(mode(sub)).toBe(0o600);
      fs.chmodSync(sub, 0o700);
      expect(mode(plain)).toBe(0o644);
      fs.chmodSync(sub, 0o600);

      // And opening them again.
      await post("/changeTree", {
        path: base,
        recursive: true,
        items: "folders",
        mode: "755",
      });
      expect(mode(sub)).toBe(0o755);
    });

    it("sets the group on one item only", async () => {
      const base = dir("group");
      const file = path.join(base, "f");
      fs.writeFileSync(file, "f");
      const result = await post("/changeTree", {
        path: base,
        items: "both",
        group: String(process.getgid!()),
      });
      expect(result.status, JSON.stringify(result.body)).toBe(200);
      expect(result.body).toMatchObject({ changed: 1, failed: 0 });
    });

    it("asks for the name of a system folder and refuses links", async () => {
      const started = vi.spyOn(jobs, "start");
      const refused = await post("/changeTree", {
        path: "/",
        recursive: true,
        items: "both",
        mode: "777",
      });
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe("system");
      const etc = await post("/changeTree", {
        path: "/etc",
        recursive: true,
        items: "files",
        mode: "644",
        confirmName: "wrong",
      });
      expect(etc.status).toBe(409);
      expect(started).not.toHaveBeenCalled();
      started.mockRestore();

      const base = dir("alias");
      fs.symlinkSync("/etc", path.join(base, "etc"));
      for (const route of ["/treeCount", "/changeTree"]) {
        const link = await post(route, {
          path: path.join(base, "etc"),
          items: "both",
          mode: "700",
        });
        expect(link.body.code).toBe("link");
      }
      const bad = await post("/changeTree", {
        path: base,
        items: "both",
        owner: "-R",
      });
      expect(bad.status).toBe(400);
    });

    it("creates, reads and repoints a link", async () => {
      const base = dir("ln");
      fs.mkdirSync(path.join(base, "data"));
      const target = path.join(base, "data", "-file");
      fs.writeFileSync(target, "x");

      const made = await post("/createLink", {
        folder: base,
        name: "-link",
        target,
        relative: true,
      });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      const link = path.join(base, "-link");
      expect(fs.readlinkSync(link)).toBe("data/-file");
      expect((await post("/readLink", { path: link })).body).toEqual({
        target: "data/-file",
        broken: false,
      });

      const again = await post("/createLink", {
        folder: base,
        name: "-link",
        target,
      });
      expect(again.status).toBe(409);

      const moved = await post("/editLink", {
        path: link,
        target: "gone",
        relative: false,
      });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(fs.readlinkSync(link)).toBe(path.join(base, "gone"));
      expect((await post("/readLink", { path: link })).body.broken).toBe(true);
      expect(
        fs.readdirSync(base).filter((name) => name.includes(".termix-")),
      ).toEqual([]);

      const notLink = await post("/editLink", { path: target, target: "a" });
      expect(notLink.status).toBe(400);
      expect((await post("/readLink", { path: target })).status).toBe(400);
      const badName = await post("/createLink", {
        folder: base,
        name: "a/b",
        target,
      });
      expect(badName.status).toBe(400);
    });

    it("marks a link with nothing behind it in the list", async () => {
      const base = dir("listing");
      fs.writeFileSync(path.join(base, "there.txt"), "x");
      fs.symlinkSync("there.txt", path.join(base, "good"));
      fs.symlinkSync("gone.txt", path.join(base, "dead"));

      const res = await server.request(
        "GET",
        `/listFiles?sessionId=${S}&path=${encodeURIComponent(base)}`,
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const byName = Object.fromEntries(
        (res.body.files as { name: string; linkBroken?: boolean }[]).map(
          (file) => [file.name, file.linkBroken ?? false],
        ),
      );
      expect(byName).toMatchObject({ good: false, dead: true });
    });

    it("works out checksums", async () => {
      const file = path.join(dir("sum"), "-data file");
      const data = crypto.randomBytes(100_000);
      fs.writeFileSync(file, data);
      for (const algorithm of ["sha256", "sha1", "md5"]) {
        const result = await post("/checksum", { path: file, algorithm });
        expect(result.status, JSON.stringify(result.body)).toBe(200);
        expect(result.body).toEqual({
          checksum: crypto.createHash(algorithm).update(data).digest("hex"),
          algorithm,
          onHost: true,
        });
      }
      const missing = await post("/checksum", {
        path: `${file}.no`,
        algorithm: "sha256",
      });
      expect(missing.status).toBe(403);
      const bad = await post("/checksum", { path: file, algorithm: "crc" });
      expect(bad.status).toBe(400);
    });

    it("reads over SFTP when the host has no tool", async () => {
      const file = path.join(dir("sftp-sum"), "f");
      fs.writeFileSync(file, "hello");
      ssh.stub.set(/TERMIX_END/, { stdout: "NOTOOL\nEND\n" });
      try {
        const result = await post("/checksum", {
          path: file,
          algorithm: "sha256",
        });
        expect(result.body).toEqual({
          checksum: crypto.createHash("sha256").update("hello").digest("hex"),
          algorithm: "sha256",
          onHost: false,
        });
      } finally {
        ssh.stub.clear();
      }
    });
  },
);
