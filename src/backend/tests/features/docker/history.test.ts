import { afterEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../../../plugins/sdk/testing.js";
import { migrations } from "../../../features/docker/migrations.js";
import { MAX_VERSIONS } from "../../../features/docker/history.js";
import { featureDir } from "../shared/feature-dir.js";
import { dockerClient, startServer, type TestServer } from "./server.js";
import { fakeSftp } from "./fake-sftp.js";

const dir = featureDir("docker", migrations);
const COMPOSE = "/opt/stacks/blog/compose.yaml";
const ENV = "/opt/stacks/blog/.env";

let server: TestServer | null = null;
let db: TestDb | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  db?.close();
  db = null;
});

async function ready(files: Map<string, string>, permissions?: string[]) {
  db = await createTestDb(dir);
  db.sqlite
    .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
    .run("user-1", "luke");
  db.sqlite.prepare("INSERT INTO ssh_data (id) VALUES (7)").run();
  const client = dockerClient();
  (client as unknown as { sftp: unknown }).sftp = (
    cb: (err: Error | undefined, sftp: unknown) => void,
  ) => cb(undefined, fakeSftp(files));
  client.reply(/compose ls -a/, { stdout: "[]" });
  client.reply(/ps -a --format json/, { stdout: "" });
  client.reply(/config --services/, { stdout: "app\n" });
  client.reply(/ down/, { stdout: "" });
  client.reply(/rm -rf/, { stdout: "" });
  client.reply(/mkdir -p/, { stdout: "" });
  server = await startServer({
    client,
    ...(permissions ? { permissions } : {}),
    mock: { settings: { stacksEnabled: true }, db: db.database },
  });
  await server.mock.ctx.settings.setHost(7, "enableStacks", true);
  await server.request("POST", "/ssh/connect", {
    body: { sessionId: "s1", hostId: 7 },
  });
  return server;
}

const base = "/stacks/s1/blog";

const save = (kind: "compose" | "env", content: string) =>
  server!.request("PUT", `${base}/${kind}`, { body: { content } });

const list = async () =>
  (await server!.request("GET", `${base}/history`)).body as {
    canEdit: boolean;
    versions: Array<{
      id: number;
      kind: string;
      origin: string;
      savedBy: string | null;
    }>;
  };

describe("stack file history", () => {
  it("keeps the version before a save and who saved the new one", async () => {
    await ready(new Map([[COMPOSE, "v1"]]));
    expect((await save("compose", "v2")).status).toBe(200);
    const { versions, canEdit } = await list();
    expect(canEdit).toBe(true);
    expect(versions.map((v) => [v.origin, v.savedBy])).toEqual([
      ["save", "luke"],
      ["host", null],
    ]);
    const first = await server!.request(
      "GET",
      `${base}/history/${versions[1].id}`,
    );
    expect(first.body).toMatchObject({
      kind: "compose",
      content: "v1",
      current: "v2",
    });
  });

  it("stores the content sealed", async () => {
    await ready(new Map([[COMPOSE, "v1"]]));
    await save("env", "TOKEN=abc\n");
    const rows = db!.sqlite
      .prepare("SELECT content FROM p_docker_file_versions")
      .all() as Array<{ content: string }>;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.content).not.toContain("TOKEN");
  });

  it("notices a change made on the host and keeps it", async () => {
    const files = new Map([[COMPOSE, "v1"]]);
    await ready(files);
    await save("compose", "v2");
    files.set(COMPOSE, "edited by hand");
    await server!.request("GET", base);
    const { versions } = await list();
    expect(versions[0]).toMatchObject({ origin: "host", savedBy: null });
    expect(versions).toHaveLength(3);
    // Loading again keeps nothing new.
    await server!.request("GET", base);
    expect((await list()).versions).toHaveLength(3);
  });

  it("keeps nothing for a stack that was only opened", async () => {
    await ready(new Map([[COMPOSE, "v1"]]));
    await server!.request("GET", base);
    expect((await list()).versions).toEqual([]);
  });

  it("restores a version without redeploying", async () => {
    const files = new Map([
      [COMPOSE, "v1"],
      [ENV, "A=1\n"],
    ]);
    await ready(files);
    await save("compose", "v2");
    await save("env", "A=2\n");
    const { versions } = await list();
    const oldEnv = versions.find(
      (v) => v.kind === "env" && v.origin === "host",
    )!;
    const restored = await server!.request(
      "POST",
      `${base}/history/${oldEnv.id}/restore`,
    );
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({ success: true, kind: "env" });
    expect(files.get(ENV)).toBe("A=1\n");
    expect(files.get(COMPOSE)).toBe("v2");
    expect((await list()).versions[0]).toMatchObject({
      kind: "env",
      origin: "restore",
    });
    expect(server!.client.commands.some((c) => / up -d/.test(c))).toBe(false);
  });

  it("records a new stack and forgets it when its files are removed", async () => {
    const files = new Map<string, string>();
    await ready(files);
    await server!.request("POST", "/stacks/s1", {
      body: { name: "blog", compose: "services: {}", env: "A=1" },
    });
    expect((await list()).versions.map((v) => v.origin)).toEqual([
      "create",
      "create",
    ]);
    await server!.request("POST", `${base}/action`, {
      body: { action: "destroy", removeFiles: true },
    });
    const left = db!.sqlite
      .prepare("SELECT COUNT(*) AS n FROM p_docker_file_versions")
      .get() as { n: number };
    expect(left.n).toBe(0);
  });

  it("caps the versions kept per stack", async () => {
    await ready(new Map([[COMPOSE, "v0"]]));
    for (let i = 1; i <= MAX_VERSIONS + 3; i++) {
      await save("compose", `v${i}`);
    }
    const { versions } = await list();
    expect(versions).toHaveLength(MAX_VERSIONS);
    const oldest = await server!.request(
      "GET",
      `${base}/history/${versions[versions.length - 1].id}`,
    );
    expect(oldest.body.content).toBe("v4");
  });

  it("hides env versions and refuses restores without edit access", async () => {
    const files = new Map([
      [COMPOSE, "v1"],
      [ENV, "SECRET=1\n"],
    ]);
    await ready(files);
    await save("compose", "v2");
    await save("env", "SECRET=2\n");
    const before = await list();
    const env = before.versions.find((v) => v.kind === "env")!;
    const compose = before.versions.find((v) => v.kind === "compose")!;
    server!.mock.ctx.hosts.checkAccess = async (_id, level) => ({
      hasAccess: level !== "edit",
      isOwner: false,
      isShared: true,
    });
    const seen = await list();
    expect(seen.canEdit).toBe(false);
    expect(seen.versions.every((v) => v.kind === "compose")).toBe(true);
    const hidden = await server!.request("GET", `${base}/history/${env.id}`);
    expect(hidden.status).toBe(403);
    expect(hidden.body.content).toBeUndefined();
    const refused = await server!.request(
      "POST",
      `${base}/history/${compose.id}/restore`,
    );
    expect(refused.status).toBe(403);
    expect(files.get(COMPOSE)).toBe("v2");
  });

  it("answers 404 for a version of another stack or a bad id", async () => {
    const files = new Map([
      [COMPOSE, "v1"],
      ["/opt/stacks/other/compose.yaml", "o1"],
    ]);
    await ready(files);
    await save("compose", "v2");
    const { versions } = await list();
    const other = await server!.request(
      "GET",
      `/stacks/s1/other/history/${versions[0].id}`,
    );
    expect(other.status).toBe(404);
    const bad = await server!.request("GET", `${base}/history/abc`);
    expect(bad.status).toBe(404);
  });
});
