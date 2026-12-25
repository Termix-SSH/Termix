import { afterEach, describe, expect, it, vi } from "vitest";
import { parseImageDefaults } from "../../../features/docker/create.js";
import {
  loginScript,
  normalizeRegistry,
  registryOf,
} from "../../../features/docker/registry.js";
import { dockerClient, startServer, type TestServer } from "./server.js";
import { createTestDb, type TestDb } from "../../../plugins/sdk/testing.js";
import { migrations } from "../../../features/docker/migrations.js";
import { featureDir } from "../shared/feature-dir.js";

const reveal = vi.hoisted(() => vi.fn(async (id: number) => id !== 4));
vi.mock("../../../hosts/usable-credential.js", () => ({
  canRevealCredential: reveal,
}));

let server: TestServer | null = null;
let db: TestDb | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  db?.close();
  db = null;
});

const ID = "a".repeat(64);
const PASSWORD = "reg-s3cret";
const ENV_VALUE = "env-s3cret value";

async function ready(
  setup: (client: ReturnType<typeof dockerClient>) => void = () => {},
) {
  const client = dockerClient();
  setup(client);
  db = await createTestDb(featureDir("docker", migrations));
  server = await startServer({
    client,
    mock: {
      db: db.database,
      credentialLogins: {
        3: { username: "bot", password: PASSWORD },
        4: { username: "shared", password: "never-sent" },
        5: { username: "", password: "" },
      },
    },
  });
  await server.request("POST", "/ssh/connect", {
    body: { sessionId: "s1", hostId: 7 },
  });
  return server;
}

/** Everything that would show in the host's process list. */
const argv = () => server!.client.commands.join("\n");
const stdin = () =>
  server!.client.streams.flatMap((stream) => stream.written).join("");

describe("image defaults", () => {
  it("reads what an image asks for", async () => {
    const inspect = JSON.stringify([
      {
        Config: {
          ExposedPorts: { "80/tcp": {}, "53/udp": {} },
          Volumes: { "/data": {} },
          Env: ["PATH=/bin", "A=b=c", "EMPTY"],
          Cmd: ["nginx", "-g", "daemon off;"],
          User: "101",
          WorkingDir: "/srv",
          Entrypoint: ["/entry.sh"],
          Labels: { maintainer: "me" },
        },
      },
    ]);
    await ready((client) => {
      client.reply(/image inspect 'nginx'/, { stdout: inspect });
      client.reply(/image inspect 'gone'/, {
        code: 1,
        stderr: "Error: No such image: gone",
      });
    });
    const res = await server!.request("GET", "/image-defaults/s1?image=nginx");
    expect(res.body).toEqual({
      present: true,
      ports: [
        { container: "53", protocol: "udp" },
        { container: "80", protocol: "tcp" },
      ],
      volumes: ["/data"],
      env: [
        { key: "PATH", value: "/bin" },
        { key: "A", value: "b=c" },
        { key: "EMPTY", value: "" },
      ],
      command: "nginx -g 'daemon off;'",
      user: "101",
      start: {
        entrypoint: ["/entry.sh"],
        workingDir: "/srv",
        healthcheck: null,
        labels: { maintainer: "me" },
      },
    });
    const gone = await server!.request("GET", "/image-defaults/s1?image=gone");
    expect(gone.body.present).toBe(false);
    const bad = await server!.request("GET", "/image-defaults/s1?image=-x");
    expect(bad.status).toBe(400);
    expect(parseImageDefaults("nope").present).toBe(false);
  });
});

describe("creating a container", () => {
  const body = {
    spec: {
      name: "web",
      image: "reg.example.com:5000/app:1",
      env: [{ key: "TOKEN", value: ENV_VALUE }],
      restart: "always",
    },
    login: { credentialId: 3, remember: true },
  };

  it("sends env values and the registry password on stdin only", async () => {
    await ready((client) => {
      client.reply(/image inspect/, { code: 1 });
      client.reply(/ create /, { stdout: `${ID}\n` });
    });
    const res = await server!.request("POST", "/create/s1", { body });
    expect(res.body).toEqual({ success: true, containerId: ID });

    expect(argv()).not.toContain(ENV_VALUE);
    expect(argv()).not.toContain(PASSWORD);
    expect(stdin()).toContain(`TOKEN=${ENV_VALUE}\n`);
    expect(stdin()).toContain(`${PASSWORD}\n`);
    expect(argv()).toContain("--password-stdin");
    expect(argv()).toContain('DOCKER_CONFIG="$d"');
    expect(argv()).toContain('rm -rf "$d"');
    expect(argv()).toContain("--env-file'\\''");
    expect(argv()).toContain(`start ${ID}`);

    const saved = await server!.request("GET", "/registries/s1");
    expect(saved.body.logins).toEqual([
      { registry: "reg.example.com:5000", credentialId: 3 },
    ]);
  });

  it("only creates when start is false", async () => {
    await ready((client) => {
      client.reply(/ create /, { stdout: `${ID}\n` });
    });
    const res = await server!.request("POST", "/create/s1", {
      body: { spec: { image: "nginx" }, start: false },
    });
    expect(res.body.success).toBe(true);
    expect(argv()).not.toContain(`start ${ID}`);
    expect(argv()).not.toContain("--env-file");
  });

  it("says which container was made when it does not start", async () => {
    await ready((client) => {
      client.reply(/ create /, { stdout: `${ID}\n` });
      client.reply(new RegExp(`start ${ID}`), {
        code: 1,
        stdout: "port is already allocated",
      });
    });
    const res = await server!.request("POST", "/create/s1", {
      body: { spec: { image: "nginx" } },
    });
    expect(res.status).toBe(422);
    expect(res.body.containerId).toBe(ID);
    expect(res.body.error).toContain("already allocated");
  });

  it("returns what the runtime said when it refuses", async () => {
    await ready((client) => {
      client.reply(/ create /, { code: 1, stdout: "name already in use" });
    });
    const res = await server!.request("POST", "/create/s1", {
      body: { spec: { image: "nginx" } },
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("already in use");
  });

  it("refuses a form that is not valid", async () => {
    await ready();
    const res = await server!.request("POST", "/create/s1", {
      body: { spec: { image: "nginx", user: "a b" } },
    });
    expect(res.status).toBe(400);
    expect(res.body.problem.field).toBe("user");
  });

  it("refuses a credential the user may only connect with", async () => {
    await ready((client) => {
      client.reply(/image inspect/, { code: 1 });
    });
    const res = await server!.request("POST", "/create/s1", {
      body: { spec: { image: "nginx" }, login: { credentialId: 4 } },
    });
    expect(res.status).toBe(403);
    expect(stdin()).not.toContain("never-sent");

    const empty = await server!.request("POST", "/create/s1", {
      body: { spec: { image: "nginx" }, login: { credentialId: 5 } },
    });
    expect(empty.status).toBe(400);
  });
});

describe("restart policy", () => {
  it("runs docker update", async () => {
    await ready((client) => {
      client.reply(/update --restart=always abc123/, { stdout: "abc123" });
      client.reply(/update --restart=no abc123/, {
        code: 1,
        stderr: "not allowed",
      });
    });
    const url = "/containers/s1/abc123/restart-policy";
    const ok = await server!.request("PUT", url, {
      body: { restart: "always" },
    });
    expect(ok.body.success).toBe(true);
    const failed = await server!.request("PUT", url, {
      body: { restart: "no" },
    });
    expect(failed.status).toBe(422);
    const bad = await server!.request("PUT", url, {
      body: { restart: "often" },
    });
    expect(bad.status).toBe(400);
  });
});

describe("registry logins", () => {
  it("checks, saves and forgets a login", async () => {
    await ready();
    const login = await server!.request("POST", "/registries/s1", {
      body: { registry: "https://ghcr.io/x", credentialId: 3 },
    });
    expect(login.body.success).toBe(true);
    expect(argv()).not.toContain(PASSWORD);
    expect(stdin()).toContain(PASSWORD);
    expect(
      (await server!.request("GET", "/registries/s1")).body.logins,
    ).toEqual([{ registry: "ghcr.io", credentialId: 3 }]);

    // The next pull from that registry uses it.
    await server!.request("POST", "/create/s1", {
      body: { spec: { image: "ghcr.io/me/app" } },
    });
    const gone = await server!.request(
      "DELETE",
      "/registries/s1?registry=ghcr.io",
    );
    expect(gone.body.success).toBe(true);
    expect(argv()).toContain("logout");
    expect(
      (await server!.request("GET", "/registries/s1")).body.logins,
    ).toEqual([]);
  });

  it("keeps the host logged in only when asked", async () => {
    await ready();
    await server!.request("POST", "/registries/s1", {
      body: {
        registry: "docker.io",
        username: "me",
        password: PASSWORD,
        keep: true,
      },
    });
    expect(argv()).toContain("--password-stdin");
    expect(argv()).not.toContain("DOCKER_CONFIG");
    expect(argv()).not.toContain(PASSWORD);
    expect(
      (await server!.request("GET", "/registries/s1")).body.logins,
    ).toEqual([]);
  });

  it("returns why the registry refused", async () => {
    await ready((client) => {
      client.reply(/--password-stdin/, {
        code: 1,
        stdout: "unauthorized: incorrect password",
      });
    });
    const res = await server!.request("POST", "/registries/s1", {
      body: { registry: "ghcr.io", username: "me", password: PASSWORD },
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("unauthorized");
    const bad = await server!.request("POST", "/registries/s1", {
      body: { registry: "a b" },
    });
    expect(bad.status).toBe(400);
  });

  it("finds the registry of an image", () => {
    expect(registryOf("nginx")).toBe("docker.io");
    expect(registryOf("library/nginx:1")).toBe("docker.io");
    expect(registryOf("ghcr.io/a/b")).toBe("ghcr.io");
    expect(registryOf("localhost/x")).toBe("localhost");
    expect(registryOf("host:5000/x:2")).toBe("host:5000");
    expect(normalizeRegistry("index.docker.io/v1/")).toBe("docker.io");
    expect(normalizeRegistry("bad name")).toBeNull();
    expect(normalizeRegistry(7)).toBeNull();
  });

  it("logs Podman in to a temporary auth file, sudo included", () => {
    const cli = {
      runtime: "podman",
      path: null,
      sudo: "passwordless",
    } as const;
    const script = loginScript(cli, [
      { registry: "quay.io", username: "u", password: PASSWORD },
    ]);
    expect(script.setup).toContain("sudo -n env rm -rf");
    expect(script.env).toContain('REGISTRY_AUTH_FILE="$d/config.json"');
    expect(script.setup).not.toContain(PASSWORD);
    expect(script.stdin).toBe(`${PASSWORD}\n`);
    // Login chatter is only shown when it fails.
    expect(script.setup).toContain('>"$d/login.log" 2>&1 || { cat');
    expect(
      loginScript(
        cli,
        [{ registry: "quay.io", username: "u", password: PASSWORD }],
        true,
      ).setup,
    ).not.toContain("login.log");
    expect(() =>
      loginScript(cli, [
        { registry: "quay.io", username: "u", password: "a\nb" },
      ]),
    ).toThrow();
    expect(loginScript(cli, []).setup).toBe("");
  });
});

describe("pulls with a login", () => {
  it("uses a typed login without putting it in the operation", async () => {
    await ready();
    const res = await server!.request("POST", "/resources/s1/pull-image", {
      body: {
        image: "reg.example.com/app",
        login: { username: "me", password: PASSWORD },
      },
    });
    expect(res.body.success).toBe(true);
    expect(argv()).not.toContain(PASSWORD);
    expect(stdin()).toContain(PASSWORD);
  });

  it("uses the saved login for a pull operation and a stack deploy", async () => {
    await ready();
    // No compose file in the stacks folder, so it runs by project name.
    Object.assign(server!.client, {
      sftp: (done: (err: null, sftp: unknown) => void) =>
        done(null, {
          stat: (_path: string, reply: (err: Error) => void) =>
            reply(new Error("missing")),
          end: () => {},
        }),
    });
    await server!.request("POST", "/registries/s1", {
      body: { registry: "reg.example.com", credentialId: 3 },
    });
    const before = server!.client.commands.length;
    const pulled = await server!.request("POST", "/resources/s1/pull-image", {
      body: { image: "reg.example.com/app" },
    });
    expect(pulled.body.success).toBe(true);
    const after = server!.client.commands.slice(before).join("\n");
    expect(after).toContain("--password-stdin");
    expect(after).toContain("pull");

    await server!.mock.ctx.settings.set("stacksEnabled", true);
    await server!.mock.ctx.settings.setHost(7, "enableStacks", true);
    const start = server!.client.commands.length;
    const deployed = await server!.request("POST", "/stacks/s1/blog/action", {
      body: { action: "deploy" },
    });
    expect(deployed.body.success).toBe(true);
    const run = server!.client.commands.slice(start).join("\n");
    expect(run).toContain("--password-stdin");
    expect(run).toContain("compose -p blog");
    expect(run).not.toContain(PASSWORD);
  });
});
