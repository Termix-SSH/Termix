// The Git stack routes end to end: real git and a real folder stand in for
// the host, and a fake smart HTTP server for the no-git path.
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => ({
  repos: "",
  requests: [] as Array<{ url: string; auth: string }>,
}));

vi.mock("../../../network/safe-outbound-fetch.js", () => ({
  safeOutboundFetch: vi.fn(async (url: string, init: RequestInit) => {
    const { execFileSync } = await import("node:child_process");
    const headers = init.headers as Record<string, string>;
    net.requests.push({ url, auth: headers.Authorization ?? "" });
    const target = new URL(url);
    const [, name] = target.pathname.split("/");
    const advertise = target.pathname.endsWith("/info/refs");
    const protocol = headers["Git-Protocol"] ?? headers["git-protocol"] ?? "";
    const out = execFileSync(
      "git",
      [
        "upload-pack",
        "--stateless-rpc",
        ...(advertise ? ["--advertise-refs"] : []),
        `${net.repos}/${name}`,
      ],
      {
        input: advertise ? undefined : Buffer.from(init.body as Uint8Array),
        env: { ...process.env, GIT_PROTOCOL: protocol },
      },
    );
    const preamble =
      advertise && !protocol.includes("version=2")
        ? "001e# service=git-upload-pack\n0000"
        : "";
    return new Response(Buffer.concat([Buffer.from(preamble), out]), {
      status: 200,
      headers: {
        "content-type": advertise
          ? "application/x-git-upload-pack-advertisement"
          : "application/x-git-upload-pack-result",
      },
    });
  }),
}));

vi.mock("../../../hosts/typed-address.js", () => ({
  isRefusedAddress: () => false,
  typedAddressAllowed: async () => true,
}));

vi.mock("../../../hosts/usable-credential.js", () => ({
  canRevealCredential: vi.fn(async (id: number) => id === 5),
  findUsableCredential: vi.fn(async (id: number) =>
    id === 5 ? { username: "bot", password: "tok-123" } : null,
  ),
}));

import { createTestDb, type TestDb } from "../../../plugins/sdk/testing.js";
import { migrations } from "../../../features/docker/migrations.js";
import { featureDir } from "../shared/feature-dir.js";
import { FakeClient, type FakeStream } from "./fake-ssh.js";
import { commitFiles, localClient, makeRepo } from "./git-shell.js";
import { jobs } from "../../../jobs/jobs.js";
import { startServer, type TestServer } from "./server.js";

const COMPOSE = "services:\n  web:\n    image: nginx\n";

let base: string;
let root: string;
let repo: string;
let server: TestServer | null = null;
let db: TestDb | null = null;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "termix-gitroutes-"));
  root = join(base, "stacks");
  repo = makeRepo(join(base, "repos", "app"), {
    "deploy/compose.yaml": COMPOSE,
    "deploy/site/index.html": "one\n",
    "run.sh": "#!/bin/sh\n",
  });
  chmodSync(join(repo, "run.sh"), 0o755);
  commitFiles(repo, { "run.sh": "#!/bin/sh\necho\n" }, "executable");
  symlinkSync("/etc/passwd", join(repo, "leak"));
  execFileSync("git", ["-C", repo, "add", "leak"]);
  commitFiles(repo, {}, "link");
  net.repos = join(base, "repos");
  net.requests = [];
});

afterEach(async () => {
  await server?.close();
  server = null;
  db?.close();
  db = null;
  rmSync(base, { recursive: true, force: true });
});

/** SFTP over the local disk. */
function diskSftp() {
  const done = (work: () => void) => (cb: (err?: Error | null) => void) => {
    try {
      work();
      cb();
    } catch (error) {
      cb(error as Error);
    }
  };
  const stats =
    (read: typeof statSync) =>
    (path: string, cb: (err: Error | null, stats?: unknown) => void) => {
      try {
        cb(null, read(path));
      } catch (error) {
        cb(error as Error);
      }
    };
  return {
    stat: stats(statSync),
    lstat: stats(lstatSync),
    readFile: (path: string, cb: (e: Error | null, d?: Buffer) => void) => {
      try {
        cb(null, readFileSync(path));
      } catch (error) {
        cb(error as Error);
      }
    },
    writeFile: (path: string, data: Buffer, ...rest: unknown[]) =>
      done(() => writeFileSync(path, data))(
        rest.at(-1) as (e?: Error | null) => void,
      ),
    rename: (from: string, to: string, cb: (e?: Error | null) => void) =>
      done(() => renameSync(from, to))(cb),
    unlink: (path: string, cb: (e?: Error | null) => void) =>
      done(() => unlinkSync(path))(cb),
    chmod: (path: string, mode: number, cb: (e?: Error | null) => void) =>
      done(() => chmodSync(path, mode))(cb),
    readdir: (path: string, cb: (e: Error | null, l?: unknown[]) => void) => {
      try {
        cb(
          null,
          readdirSync(path, { withFileTypes: true }).map((entry) => ({
            filename: entry.name,
            attrs: { isDirectory: () => entry.isDirectory() },
          })),
        );
      } catch (error) {
        cb(error as Error);
      }
    },
    end() {},
  };
}

class HostClient extends FakeClient {
  constructor(
    private hasGit: boolean,
    private composeArgs: string[],
  ) {
    super([
      [/^ver$/, { stdout: "" }],
      [/--version/, { stdout: "Docker version 27.1.1, build abc" }],
      [/compose ls -a/, { stdout: "[]" }],
    ]);
  }

  override exec(
    command: string,
    options: unknown,
    callback?: (err: Error | undefined, stream: FakeStream) => void,
  ) {
    const local = /eval "\$TERMIX_S"|^(mkdir|rm) /.test(command);
    if (!local) {
      if (command.includes("compose ")) this.composeArgs.push(command);
      return super.exec(command, options, callback);
    }
    const client = localClient(
      [],
      {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: `url.file://${net.repos}/.insteadOf`,
        GIT_CONFIG_VALUE_0: "https://git.test/",
      },
      (script) =>
        this.hasGit
          ? script
          : script.replace("command -v git ", "command -v no-such-git "),
    );
    const done = (callback ?? options) as never;
    client.exec(command, done);
    return this;
  }

  sftp(cb: (err: Error | undefined, sftp: unknown) => void) {
    cb(undefined, diskSftp());
  }
}

async function ready(hasGit = true) {
  const composeArgs: string[] = [];
  db = await createTestDb(featureDir("docker", migrations));
  db.sqlite.prepare("INSERT INTO ssh_data (id) VALUES (7)").run();
  server = await startServer({
    client: new HostClient(hasGit, composeArgs),
    mock: { settings: { stacksEnabled: true }, db: db.database },
  });
  await server.mock.ctx.settings.setHost(7, "enableStacks", true);
  await server.mock.ctx.settings.setHost(7, "stacksRoot", root);
  await server.request("POST", "/ssh/connect", {
    body: { sessionId: "s1", hostId: 7 },
  });
  return { server, composeArgs };
}

const create = (s: TestServer, body: Record<string, unknown> = {}) =>
  s.request("POST", "/stacks/s1/git", {
    body: {
      name: "app",
      url: "https://git.test/app",
      composePath: "deploy/compose.yaml",
      ...body,
    },
  });

const file = (path: string) => join(root, "app", path);
const read = (path: string) => readFileSync(file(path), "utf8");

describe.each([
  ["git on the host", true, "host"],
  ["no git on the host", false, "termix"],
])("Git stacks with %s", (_label, hasGit, mode) => {
  it("creates, shows, pulls and keeps history", async () => {
    const { server: s, composeArgs } = await ready(hasGit);

    const made = await create(s, { credentialId: 5 });
    expect(made.body).toMatchObject({
      success: true,
      mode,
      composePath: "deploy/compose.yaml",
    });
    expect(read("deploy/compose.yaml")).toBe(COMPOSE);
    if (mode === "termix") {
      // Links are left out, the executable bit is kept.
      expect(existsSync(file("leak"))).toBe(false);
      expect(statSync(file("run.sh")).mode & 0o111).not.toBe(0);
      expect(net.requests[0].auth).toBe("");
    }

    const list = await s.request("GET", "/stacks/s1");
    expect(list.body.stacks).toEqual([
      expect.objectContaining({
        name: "app",
        managed: true,
        composeFile: "deploy/compose.yaml",
        git: expect.objectContaining({ updateAvailable: false }),
      }),
    ]);

    const detail = await s.request("GET", "/stacks/s1/app");
    expect(detail.body.compose).toBe(COMPOSE);
    expect(detail.body.git).toMatchObject({ mode, branch: "main" });
    expect(composeArgs.join("\n")).toContain("-f 'compose.yaml'");
    expect(composeArgs.join("\n")).toContain(`cd '${root}/app/deploy'`);

    commitFiles(
      repo,
      { "deploy/compose.yaml": `${COMPOSE}    restart: always\n` },
      "restart",
    );
    const check = await s.request("POST", "/stacks/s1/git-check");
    expect(check.body.updates).toEqual(["app"]);
    await s.request("PATCH", "/stacks/s1/app/git", {
      body: { checkUpdates: true, branch: "main" },
    });

    const preview = await s.request("POST", "/stacks/s1/app/git/check");
    expect(preview.status).toBe(200);
    expect(
      preview.body.commits.map((c: { subject: string }) => c.subject),
    ).toEqual(["restart"]);
    expect(preview.body.files).toEqual([
      { status: "M", path: "deploy/compose.yaml" },
    ]);
    expect(preview.body.oldCompose).toBe(COMPOSE);
    expect(preview.body.newCompose).toContain("restart: always");
    expect(
      (await s.request("POST", "/stacks/s1/git-check")).body.updates,
    ).toEqual(["app"]);

    // An edit on the host blocks the pull until it is kept or thrown away.
    writeFileSync(file("deploy/site/index.html"), "mine\n");
    const info = await s.request("GET", "/stacks/s1/app/git");
    expect(info.body.localEdits).toEqual([
      expect.objectContaining({ path: "deploy/site/index.html" }),
    ]);
    const blocked = await s.request("POST", "/stacks/s1/app/git/pull", {
      body: { target: preview.body.target },
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("GIT_LOCAL_EDITS");

    const pulled = await s.request("POST", "/stacks/s1/app/git/pull", {
      body: { target: preview.body.target, local: "keep" },
    });
    expect(pulled.body).toEqual({ success: true });
    expect(read("deploy/compose.yaml")).toContain("restart: always");
    expect(read("deploy/site/index.html")).toBe("mine\n");

    const history = await s.request("GET", "/stacks/s1/app/history");
    expect(
      history.body.versions.map((v: { origin: string }) => v.origin),
    ).toEqual(["git", "git"]);

    // Saving the compose file in Termix is a local edit too.
    await s.request("PUT", "/stacks/s1/app/compose", {
      body: { content: `${COMPOSE}# mine\n` },
    });
    expect(read("deploy/compose.yaml")).toContain("# mine");
    commitFiles(repo, { "deploy/site/index.html": "two\n" }, "two");
    const next = await s.request("POST", "/stacks/s1/app/git/check");
    const discarded = await s.request("POST", "/stacks/s1/app/git/pull", {
      body: { target: next.body.target, local: "discard" },
    });
    expect(discarded.status).toBe(200);
    expect(read("deploy/compose.yaml")).not.toContain("# mine");
    expect(read("deploy/site/index.html")).toBe("two\n");

    const removed = await s.request("POST", "/stacks/s1/app/action", {
      body: { action: "destroy", removeFiles: true },
    });
    expect(removed.status).toBe(200);
    expect(existsSync(file(""))).toBe(false);
    expect(existsSync(join(root, ".git-stacks", "app"))).toBe(false);
    expect((await s.request("GET", "/stacks/s1/app/git")).status).toBe(404);
  }, 60_000);
});

describe("Git stack input", () => {
  it("refuses hostile input and unusable credentials", async () => {
    const { server: s } = await ready();
    jobs.clear();

    for (const url of [
      "ext::sh -c 'touch x'",
      "file:///etc",
      "--upload-pack=x",
    ]) {
      expect((await create(s, { url })).status).toBe(400);
    }
    expect((await create(s, { branch: "-b" })).status).toBe(400);
    expect((await create(s, { composePath: "../x.yml" })).status).toBe(400);
    // Nothing above got as far as a job.
    expect(await jobs.list("user-1")).toEqual([]);
    expect((await create(s, { credentialId: 6 })).status).toBe(403);
    expect((await create(s, { credentialId: "x" })).status).toBe(400);
    expect((await create(s, { name: "../app" })).status).toBe(400);
    expect((await create(s, { composePath: "nope.yaml" })).status).toBe(400);
    expect(existsSync(file(""))).toBe(false);
  });

  it("wants https when the host has no git", async () => {
    const { server: s } = await ready(false);
    const made = await create(s, { url: "git@git.test:app.git" });
    expect(made.status).toBe(422);
    expect(made.body.code).toBe("GIT_MISSING");
  });

  it("does not write through a link on the host", async () => {
    const { server: s } = await ready(false);
    await create(s);
    const outside = join(base, "outside");
    execFileSync("mkdir", [outside]);
    rmSync(file("deploy/site"), { recursive: true });
    symlinkSync(outside, file("deploy/site"));
    commitFiles(repo, { "deploy/site/index.html": "evil\n" }, "evil");
    const preview = await s.request("POST", "/stacks/s1/app/git/check");
    const pulled = await s.request("POST", "/stacks/s1/app/git/pull", {
      body: { target: preview.body.target, local: "discard" },
    });
    expect(pulled.status).toBe(422);
    expect(existsSync(join(outside, "index.html"))).toBe(false);
  }, 60_000);

  it("needs edit access to create or pull", async () => {
    const { server: s } = await ready();
    const made = await s.request("POST", "/stacks/s1/git", {
      user: "user-2",
      body: { name: "app", url: "https://git.test/app" },
    });
    expect(made.status).toBeGreaterThanOrEqual(400);
    expect(existsSync(file(""))).toBe(false);
  });
});
