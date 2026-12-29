import crypto from "node:crypto";
import fs from "node:fs";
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
  dialHost,
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { speedLimits } from "../../../features/file-manager/speed-limit.js";
import { startServer, type TestServer } from "./helpers.js";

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

const MB = 1024 * 1024;
let source: LocalSshServer;
let dest: LocalSshServer;
let server: TestServer;
let root: string;
let from: string;
let to: string;
let round = 0;
let offline = false;

const post = (route: string, body: Record<string, unknown>) =>
  server.request("POST", route, { body });

async function start(body: Record<string, unknown>): Promise<string> {
  const res = await post("/transferToHost", {
    sourceSessionId: "src",
    destSessionId: "dst",
    ...body,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.transferId;
}

const state = async (id: string) =>
  (await server.request("GET", `/transferStatus/${id}`)).body;

async function finished(id: string) {
  await vi.waitFor(
    async () => expect((await state(id)).status).not.toBe("running"),
    { timeout: 30_000, interval: 20 },
  );
  return state(id);
}

const transfer = async (body: Record<string, unknown>) =>
  finished(await start(body));

const moving = (id: string) =>
  vi.waitFor(
    async () => expect((await state(id)).bytesTransferred).toBeGreaterThan(MB),
    { timeout: 10_000, interval: 10 },
  );

/** Every name below a folder, hidden ones too. */
const names = (dir: string) =>
  (fs.readdirSync(dir, { recursive: true }) as string[]).sort();

const write = (file: string, content: string | Buffer, mode = 0o644) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  fs.chmodSync(file, mode);
  return file;
};
const read = (file: string) => fs.readFileSync(file, "utf8");

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "fm-safe-xfer-"));
  const tmp = (name: string) => {
    fs.mkdirSync(path.join(root, name));
    return path.join(root, name);
  };
  source = await startLocalSshServer(root, { privateTmp: tmp("src-tmp") });
  dest = await startLocalSshServer(root, { privateTmp: tmp("dst-tmp") });
  const host = (id: number, port: number) => ({
    id,
    ip: "127.0.0.1",
    port,
    username: "tester",
    userId: "user-1",
    authType: "password",
    password: "secret",
  });
  server = await startServer({
    sshHosts: [host(1, source.port), host(2, dest.port)],
    sshConnect: (host) =>
      offline
        ? Promise.reject(new Error("connect ECONNREFUSED"))
        : dialHost(host),
  });
  for (const [sessionId, hostId, port] of [
    ["src", 1, source.port],
    ["dst", 2, dest.port],
  ]) {
    const res = await post("/connect", {
      sessionId,
      hostId,
      ip: "127.0.0.1",
      port,
      username: "tester",
    });
    expect(res.status).toBe(200);
  }
}, 30_000);

beforeEach(() => {
  round += 1;
  from = path.join(root, `from-${round}`);
  to = path.join(root, `to-${round}`);
  fs.mkdirSync(from);
  fs.mkdirSync(to);
});

afterEach(() => {
  for (const { faults } of [source, dest])
    for (const key of Object.keys(faults) as Array<keyof typeof faults>)
      delete faults[key];
  speedLimits.setSource(async () => 0);
});

afterAll(async () => {
  for (const sessionId of ["src", "dst"])
    await post("/disconnect", { sessionId });
  await server.close();
  await source.close();
  await dest.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("what a move keeps", { timeout: 40_000 }, () => {
  it.each(["item_sftp", "tar"])(
    "moves links, empty folders, modes and times (%s)",
    async (methodPreference) => {
      const app = path.join(from, "app");
      const script = write(path.join(app, "run.sh"), "go", 0o750);
      const old = new Date("2020-02-03T04:05:06Z");
      fs.utimesSync(script, old, old);
      fs.mkdirSync(path.join(app, "empty"));
      fs.symlinkSync("run.sh", path.join(app, "latest"));
      fs.symlinkSync("/nowhere/at all", path.join(app, "broken"));
      fs.mkdirSync(path.join(app, "locked"));
      fs.chmodSync(path.join(app, "locked"), 0o500);

      const done = await transfer({
        sourcePaths: [app],
        destPath: to,
        move: true,
        methodPreference,
      });
      expect(done, JSON.stringify(done)).toMatchObject({
        status: "success",
        method: methodPreference,
        sourceDeleted: true,
      });
      expect(fs.existsSync(app)).toBe(false);
      const made = path.join(to, "app");
      expect(names(to)).toEqual([
        "app",
        "app/broken",
        "app/empty",
        "app/latest",
        "app/locked",
        "app/run.sh",
      ]);
      expect(fs.readlinkSync(path.join(made, "latest"))).toBe("run.sh");
      expect(fs.readlinkSync(path.join(made, "broken"))).toBe(
        "/nowhere/at all",
      );
      const stats = fs.statSync(path.join(made, "run.sh"));
      expect(stats.mode & 0o777).toBe(0o750);
      expect(stats.mtime).toEqual(old);
      expect(fs.statSync(path.join(made, "locked")).mode & 0o777).toBe(0o500);
      expect(names(path.join(root, "src-tmp"))).toEqual([]);
      expect(names(path.join(root, "dst-tmp"))).toEqual([]);
    },
  );

  it("follows a picked link and only removes the link", async () => {
    const real = write(path.join(from, "real", "a.txt"), "a");
    const link = path.join(from, "link");
    fs.symlinkSync("real", link);
    const done = await transfer({
      sourcePaths: [link],
      destPath: to,
      move: true,
      methodPreference: "tar",
    });
    expect(done.status, JSON.stringify(done)).toBe("success");
    expect(read(path.join(to, "link", "a.txt"))).toBe("a");
    expect(fs.lstatSync(path.join(to, "link")).isDirectory()).toBe(true);
    expect(fs.existsSync(link)).toBe(false);
    expect(read(real)).toBe("a");
  });

  it("keeps the whole source when one file can't be read", async () => {
    write(path.join(from, "app", "ok.txt"), "ok");
    const closed = write(path.join(from, "app", "closed.txt"), "secret", 0);
    const done = await transfer({
      sourcePaths: [path.join(from, "app")],
      destPath: to,
      move: true,
      methodPreference: "item_sftp",
    });
    expect(done).toMatchObject({
      status: "partial",
      failedPaths: [closed],
      sourceDeleted: false,
    });
    expect(names(from)).toEqual(["app", "app/closed.txt", "app/ok.txt"]);
    expect(names(to)).toEqual(["app", "app/ok.txt"]);
  });

  it.each(["item_sftp", "tar"])(
    "keeps a source that got something new meanwhile (%s)",
    async (methodPreference) => {
      const app = path.join(from, "app");
      for (const name of ["a.bin", "b.bin"])
        write(path.join(app, name), crypto.randomBytes(3 * MB));
      speedLimits.setSource(async () => 4 * MB);
      const id = await start({
        sourcePaths: [app],
        destPath: to,
        move: true,
        methodPreference,
      });
      await moving(id);
      write(path.join(app, "late.txt"), "late");
      speedLimits.setSource(async () => 0);
      const done = await finished(id);
      expect(done.status).toBe("error");
      expect(done.sourceDeleted).toBeFalsy();
      expect(names(app)).toEqual(["a.bin", "b.bin", "late.txt"]);
      expect(names(to)).toEqual(["app", "app/a.bin", "app/b.bin"]);
    },
  );
});

describe("two hosts that are one machine", { timeout: 40_000 }, () => {
  it.each([true, false])("leaves a file alone (move %s)", async (move) => {
    const file = write(path.join(from, "only.txt"), "only copy");
    const done = await transfer({
      sourcePaths: [file],
      destPath: file,
      move,
    });
    expect(done.status).toBe("error");
    expect(done.message).toMatch(/the same/);
    expect(read(file)).toBe("only copy");
    expect(names(from)).toEqual(["only.txt"]);
  });

  it.each(["item_sftp", "tar"])(
    "leaves a folder alone (%s)",
    async (methodPreference) => {
      const file = write(path.join(from, "app", "only.txt"), "only copy");
      const done = await transfer({
        sourcePaths: [path.join(from, "app")],
        destPath: from,
        move: true,
        methodPreference,
      });
      expect(done.status).toBe("error");
      expect(read(file)).toBe("only copy");
      expect(names(from)).toEqual(["app", "app/only.txt"]);
    },
  );

  it("keeps a folder that is moved into itself", async () => {
    const app = path.join(from, "app");
    write(path.join(app, "a.txt"), "a");
    fs.mkdirSync(path.join(app, "inner"));
    const done = await transfer({
      sourcePaths: [app],
      destPath: path.join(app, "inner"),
      move: true,
    });
    expect(done.status).toBe("error");
    expect(read(path.join(app, "a.txt"))).toBe("a");
  });
});

describe("files that were there before", { timeout: 40_000 }, () => {
  it("keeps the old file when the disk is full", async () => {
    const file = write(path.join(from, "a.bin"), crypto.randomBytes(2 * MB));
    const target = write(path.join(to, "a.bin"), "old");
    dest.faults.room = MB;
    const done = await transfer({ sourcePaths: [file], destPath: target });
    expect(done.status).toBe("error");
    expect(read(target)).toBe("old");
    expect(names(to)).toEqual(["a.bin"]);
  });

  it("removes only what it made after a failed folder copy", async () => {
    write(path.join(from, "app", "big.bin"), crypto.randomBytes(MB));
    write(path.join(from, "app", "new", "small.bin"), "new small");
    write(path.join(from, "app", "same.txt"), "new");
    write(path.join(to, "app", "same.txt"), "old");
    write(path.join(to, "app", "mine.txt"), "mine");
    dest.faults.room = MB + 5;
    const done = await transfer({
      sourcePaths: [path.join(from, "app")],
      destPath: to,
      move: true,
      methodPreference: "tar",
    });
    expect(done.status).toBe("error");
    expect(names(to)).toEqual(["app", "app/mine.txt", "app/same.txt"]);
    expect(read(path.join(to, "app", "same.txt"))).toBe("old");
    expect(names(from)).toHaveLength(5);
  });

  it("merges into a folder and keeps the mode of what it replaces", async () => {
    write(path.join(from, "app", "same.txt"), "new", 0o644);
    write(path.join(to, "app", "same.txt"), "old", 0o600);
    write(path.join(to, "app", "mine.txt"), "mine");
    const done = await transfer({
      sourcePaths: [path.join(from, "app")],
      destPath: to,
      methodPreference: "tar",
    });
    expect(done).toMatchObject({ status: "success", method: "item_sftp" });
    expect(read(path.join(to, "app", "same.txt"))).toBe("new");
    expect(read(path.join(to, "app", "mine.txt"))).toBe("mine");
    expect(fs.statSync(path.join(to, "app", "same.txt")).mode & 0o777).toBe(
      0o600,
    );
  });

  it("keeps them after a cancel, and cleanup only takes the new ones", async () => {
    const file = write(path.join(from, "a.bin"), crypto.randomBytes(6 * MB));
    const other = write(path.join(from, "b.bin"), crypto.randomBytes(8 * MB));
    write(path.join(to, "a.bin"), "old");
    speedLimits.setSource(async () => 8 * MB);
    const id = await start({
      sourcePaths: [file, other],
      destPath: to,
      methodPreference: "item_sftp",
    });
    await vi.waitFor(
      async () =>
        expect((await state(id)).bytesTransferred).toBeGreaterThan(9 * MB),
      { timeout: 15_000, interval: 10 },
    );
    await post(`/transferCancel/${id}`, {});
    expect(await finished(id)).toMatchObject({
      status: "cancelled",
      partialDestRemaining: true,
    });
    expect(names(to)).toEqual(["a.bin", "b.bin"]);
    expect(read(path.join(to, "a.bin"))).toBe("old");
    await post(`/transferCleanup/${id}`, {});
    expect(names(to)).toEqual(["a.bin"]);
    expect(read(path.join(to, "a.bin"))).toBe("old");
  });

  it("goes on with a retry after the host was gone", async () => {
    const files = ["a.bin", "b.bin", "c.bin"].map((name) =>
      write(path.join(from, name), crypto.randomBytes(3 * MB)),
    );
    write(path.join(to, "c.bin"), "old");
    speedLimits.setSource(async () => 8 * MB);
    const id = await start({
      sourcePaths: files,
      destPath: to,
      move: true,
      methodPreference: "item_sftp",
    });
    await vi.waitFor(
      async () => expect((await state(id)).itemsCompleted).toBe(1),
      { timeout: 10_000, interval: 5 },
    );
    offline = true;
    try {
      dest.drop(1);
      expect(await finished(id)).toMatchObject({
        status: "error",
        retryable: true,
      });
    } finally {
      offline = false;
    }
    expect(read(path.join(to, "c.bin"))).toBe("old");
    expect(names(from)).toHaveLength(3);
    speedLimits.setSource(async () => 0);
    const content = files.map((file) => fs.readFileSync(file));
    expect((await post(`/transferRetry/${id}`, {})).status).toBe(200);
    expect((await finished(id)).status).toBe("success");
    expect(names(to)).toEqual(["a.bin", "b.bin", "c.bin"]);
    for (const [i, name] of names(to).entries())
      expect(fs.readFileSync(path.join(to, name)).equals(content[i])).toBe(
        true,
      );
    expect(names(from)).toEqual([]);
  });

  it("replaces a file in a folder the login can't write to", async () => {
    const file = write(path.join(from, "a.conf"), "new");
    const target = write(path.join(to, "a.conf"), "old");
    const { ino } = fs.statSync(target);
    fs.chmodSync(to, 0o555);
    try {
      const done = await transfer({ sourcePaths: [file], destPath: target });
      expect(done.status, JSON.stringify(done)).toBe("success");
    } finally {
      fs.chmodSync(to, 0o755);
    }
    expect(read(target)).toBe("new");
    expect(fs.statSync(target).ino).toBe(ino);
  });

  it("writes nothing through a link inside the destination", async () => {
    write(path.join(from, "app", "logs", "a.log"), "a");
    const outside = path.join(root, `outside-${round}`);
    fs.mkdirSync(outside);
    fs.mkdirSync(path.join(to, "app"));
    fs.symlinkSync(outside, path.join(to, "app", "logs"));
    const done = await transfer({
      sourcePaths: [path.join(from, "app")],
      destPath: to,
      methodPreference: "item_sftp",
    });
    expect(done.status).toBe("partial");
    expect(names(outside)).toEqual([]);
  });

  it("goes on file by file when tar fails on one side", async () => {
    write(path.join(from, "app", "a.txt"), "a");
    dest.faults.prefix = 'tar() { command tar "$@"; return 2; }; ';
    const done = await transfer({
      sourcePaths: [path.join(from, "app")],
      destPath: to,
      methodPreference: "tar",
    });
    expect(done).toMatchObject({ status: "success", method: "item_sftp" });
    expect(names(to)).toEqual(["app", "app/a.txt"]);
  });
});

describe("requests and names it refuses", () => {
  it.each([
    [["/"]],
    [["//"]],
    [[""]],
    [[7]],
    [["/a/.."]],
    [["relative"]],
    [["/a", "/"]],
    [[]],
  ])("refuses to copy %j", async (sourcePaths) => {
    for (const route of ["/transferToHost", "/transferMethodPreview"]) {
      const res = await post(route, {
        sourceSessionId: "src",
        destSessionId: "dst",
        sourcePaths,
        destPath: to,
      });
      expect(res.status).toBe(400);
    }
  });

  it("refuses two picked items with one name", async () => {
    const one = write(path.join(from, "x", "a.txt"), "1");
    const two = write(path.join(from, "y", "a.txt"), "2");
    const done = await transfer({
      sourcePaths: [one, two],
      destPath: to,
      move: true,
    });
    expect(done.message).toMatch(/same name/);
    expect(read(one) + read(two)).toBe("12");
    expect(names(to)).toEqual([]);
  });

  it("copies names with quotes, dashes, newlines and backslashes", async () => {
    const odd = ["-rf", "it's", "new\nline", "back\\slash", "$(id)", " space "];
    for (const name of odd) write(path.join(from, name, name), name);
    for (const methodPreference of ["tar", "item_sftp"]) {
      const target = path.join(to, methodPreference);
      const done = await transfer({
        sourcePaths: odd.map((name) => path.join(from, name)),
        destPath: target,
        methodPreference,
      });
      expect(done).toMatchObject({
        status: "success",
        method: methodPreference,
      });
      expect(fs.readdirSync(target).sort()).toEqual([...odd].sort());
      for (const name of odd)
        expect(read(path.join(target, name, name))).toBe(name);
    }
  });
});
