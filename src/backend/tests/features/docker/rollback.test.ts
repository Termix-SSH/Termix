import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dialScript,
  parseReply,
  requestText,
} from "../../../features/docker/engine-api.js";
import {
  recreateRequest,
  type ContainerInspect,
} from "../../../features/docker/recreate.js";
import {
  isKeptRef,
  rollbackTag,
} from "../../../features/docker/rollback-tags.js";
import { KEEP_MS } from "../../../features/docker/rollback.js";
import { FakeStream } from "./fake-ssh.js";
import { dockerClient, startServer, type TestServer } from "./server.js";

let server: TestServer | null = null;

afterEach(async () => {
  vi.useRealTimers();
  await server?.close();
  server = null;
});

const OLD = `sha256:${"a".repeat(64)}`;
const NEW = `sha256:${"b".repeat(64)}`;

const LABELS = {
  "com.docker.compose.project": "blog",
  "com.docker.compose.service": "app",
  "com.docker.compose.project.working_dir": "/opt/stacks/blog",
  "com.docker.compose.project.config_files": "/opt/stacks/blog/compose.yaml",
};

const container = (over: Partial<ContainerInspect> = {}): ContainerInspect => ({
  Id: "c".repeat(64),
  Name: "/web",
  Image: OLD,
  State: { Running: true },
  Config: {
    Hostname: "c".repeat(12),
    Image: "nginx",
    Env: ["PATH=/bin", "TOKEN=x"],
    Cmd: ["nginx"],
    Entrypoint: ["/entry.sh"],
    WorkingDir: "/app",
    User: "1000",
    Labels: { mine: "1", "from.image": "yes" },
    ExposedPorts: { "80/tcp": {}, "9000/tcp": {} },
    Volumes: { "/var/lib/data": {} },
    MacAddress: "aa",
  },
  HostConfig: { Binds: ["/srv:/srv"], NetworkMode: "front" },
  NetworkSettings: {
    Networks: {
      back: { Aliases: ["db", "c".repeat(12)], IPAMConfig: { a: 1 } },
      front: { Aliases: ["c".repeat(12)] },
    },
  },
  Mounts: [
    { Type: "volume", Name: "anon123", Destination: "/var/lib/data", RW: true },
    { Type: "bind", Destination: "/srv", RW: true },
  ],
  ...over,
});

const IMAGE_CONFIG = {
  Env: ["PATH=/bin"],
  Cmd: ["nginx"],
  Entrypoint: ["/entry.sh"],
  WorkingDir: "/app",
  User: "",
  Labels: { "from.image": "yes" },
  ExposedPorts: { "80/tcp": {} },
  Volumes: { "/var/lib/data": {} },
};

describe("making a container again", () => {
  it("drops what came from the image and keeps the rest", () => {
    const { body, networks } = recreateRequest(
      container(),
      IMAGE_CONFIG,
      "nginx:new",
    );
    expect(body).toMatchObject({
      Image: "nginx:new",
      Env: ["TOKEN=x"],
      User: "1000",
      Labels: { mine: "1" },
      ExposedPorts: { "9000/tcp": {} },
      Volumes: {},
    });
    for (const gone of [
      "Cmd",
      "Entrypoint",
      "WorkingDir",
      "Hostname",
      "MacAddress",
    ]) {
      expect(body).not.toHaveProperty(gone);
    }
    // The unnamed volume keeps its data.
    expect((body.HostConfig as { Binds: string[] }).Binds).toEqual([
      "/srv:/srv",
      "anon123:/var/lib/data",
    ]);
    expect(body.NetworkingConfig).toEqual({ EndpointsConfig: { front: {} } });
    expect(networks).toEqual([
      { name: "back", endpoint: { IPAMConfig: { a: 1 }, Aliases: ["db"] } },
    ]);
  });

  it("keeps a command that was set on top of the image entrypoint", () => {
    const old = container();
    old.Config.Entrypoint = ["/mine.sh"];
    old.HostConfig = { NetworkMode: "host" };
    const { body, networks } = recreateRequest(old, IMAGE_CONFIG, "x");
    expect(body.Entrypoint).toEqual(["/mine.sh"]);
    expect(body.Cmd).toEqual(["nginx"]);
    expect(body).not.toHaveProperty("NetworkingConfig");
    expect(networks).toEqual([]);
  });

  it("sends a CPU limit one way, since Podman reports both", () => {
    const old = container();
    old.HostConfig = { NanoCpus: 5e8, CpuPeriod: 100000, CpuQuota: 50000 };
    const { body } = recreateRequest(old, IMAGE_CONFIG, "x");
    expect(body.HostConfig).toEqual({
      NanoCpus: 5e8,
      Binds: expect.any(Array),
    });

    old.HostConfig = { NanoCpus: 0, CpuPeriod: 100000, CpuQuota: 50000 };
    expect(
      recreateRequest(old, IMAGE_CONFIG, "x").body.HostConfig,
    ).toMatchObject({ CpuPeriod: 100000, CpuQuota: 50000 });
  });

  it("tags kept images per container", () => {
    const tag = rollbackTag("My_App.1", OLD);
    expect(tag).toMatch(/^termix-rollback\/my-app-1-[0-9a-f]{6}:a{12}$/);
    expect(rollbackTag("my-app-1", OLD)).not.toBe(tag);
    expect(isKeptRef(`localhost/${tag}`)).toBe(true);
    expect(isKeptRef("nginx:1")).toBe(false);
  });

  it("speaks HTTP over dial-stdio", () => {
    expect(requestText("POST", "/x", { a: 1 })).toContain(
      'Content-Length: 7\r\n\r\n{"a":1}',
    );
    const chunked =
      'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n7\r\n{"a":1}\r\n0\r\n\r\n';
    expect(parseReply(Buffer.from(chunked))).toEqual({
      status: 200,
      body: { a: 1 },
    });
    expect(parseReply(Buffer.from(chunked.slice(0, -9)))).toBeNull();
    expect(
      parseReply(
        Buffer.from("HTTP/1.1 404 x\r\nContent-Length: 4\r\n\r\ngone"),
      ),
    ).toEqual({ status: 404, body: "gone" });
    expect(parseReply(Buffer.from("HTTP/1.1 204 x\r\n\r\n"))).toEqual({
      status: 204,
      body: null,
    });
    expect(
      dialScript({ runtime: "docker", path: null, sudo: "none" }),
    ).toContain("docker system dial-stdio");
    const podman = dialScript({ runtime: "podman", path: null, sudo: "none" });
    expect(podman).toContain("system service");
    expect(podman).toContain('rm -rf "$d"');
  });
});

/** A dial-stdio channel that answers each request from `answer`. */
function engine(
  client: ReturnType<typeof dockerClient>,
  answer: (method: string, path: string, body: string) => [number, unknown],
) {
  const calls: string[] = [];
  // The request is already written when the fake runs the reply.
  client.reply(/system dial-stdio/, (stream: FakeStream) => {
    const [head, body] = stream.written.join("").split("\r\n\r\n");
    const [method, path] = head.split(" ");
    calls.push(`${method} ${path}`);
    const [status, reply] = answer(method, path, body);
    const text = reply === null ? "" : JSON.stringify(reply);
    setImmediate(() =>
      stream.emit(
        "data",
        Buffer.from(
          status === 204
            ? "HTTP/1.1 204 No Content\r\n\r\n"
            : `HTTP/1.1 ${status} x\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`,
        ),
      ),
    );
  });
  return calls;
}

async function ready(setup: (client: ReturnType<typeof dockerClient>) => void) {
  const client = dockerClient();
  setup(client);
  server = await startServer({ client });
  await server.request("POST", "/ssh/connect", {
    body: { sessionId: "s1", hostId: 7 },
  });
  return server;
}

const argv = () => server!.client.commands.join("\n");
const rollbacks = async () =>
  (await server!.request("GET", "/rollbacks/s1")).body.rollbacks;

/** A compose service whose update moves it from OLD to NEW. */
function composeHost(client: ReturnType<typeof dockerClient>) {
  let current = OLD;
  client.reply(/ inspect abc123/, {
    stdout: JSON.stringify([
      {
        Name: "/web",
        Image: OLD,
        State: { Running: true },
        Config: { Image: "nginx:1", Labels: LABELS },
      },
    ]),
  });
  client.reply(/image inspect .*RepoDigests/, {
    stdout: `["nginx@sha256:${"d".repeat(64)}"]`,
  });
  client.reply(/ inspect --format '\{\{\.Image\}\}' web/, (stream) =>
    stream.finish(`${current}\n`),
  );
  client.reply(/compose .* up -d app/, (stream) => {
    current = NEW;
    stream.finish("recreated");
  });
  client.reply(/compose .* up -d --no-deps --force-recreate app/, (stream) => {
    current = OLD;
    stream.finish("back");
  });
}

describe("going back after an update", () => {
  it("keeps the old image of a compose service and restores it", async () => {
    await ready(composeHost);
    const updated = await server!.request("POST", "/updates/s1/abc123");
    expect(updated.body.success).toBe(true);
    expect(argv()).toContain(`image tag '${OLD}' 'termix-rollback/web-`);
    expect(await rollbacks()).toEqual([
      expect.objectContaining({
        name: "web",
        image: "nginx:1",
        oldImage: "a".repeat(12),
        compose: true,
      }),
    ]);

    const back = await server!.request("POST", "/rollbacks/s1/web/restore");
    expect(back.body.success).toBe(true);
    expect(argv()).toContain(`image tag '${OLD}' 'nginx:1'`);
    expect(argv()).toContain("up -d --no-deps --force-recreate app");
    expect(argv()).toContain("image rm 'termix-rollback/web-");
    expect(await rollbacks()).toEqual([]);
    expect(
      (await server!.request("POST", "/rollbacks/s1/web/restore")).status,
    ).toBe(404);
  });

  it("keeps nothing when the update changed nothing", async () => {
    await ready((client) => {
      composeHost(client);
      client.reply(/compose .* up -d app/, { stdout: "up to date" });
    });
    await server!.request("POST", "/updates/s1/abc123");
    expect(await rollbacks()).toEqual([]);
    expect(argv()).toContain("image rm 'termix-rollback/web-");
  });

  it("forgets when told the update is fine, or after 14 days", async () => {
    await ready(composeHost);
    await server!.request("POST", "/updates/s1/abc123");
    const fine = await server!.request("DELETE", "/rollbacks/s1/web");
    expect(fine.body.success).toBe(true);
    expect((await server!.request("DELETE", "/rollbacks/s1/web")).status).toBe(
      404,
    );

    await server!.request("POST", "/updates/s1/abc123");
    expect(await rollbacks()).toHaveLength(1);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + KEEP_MS + 1000);
    expect(await rollbacks()).toEqual([]);
  });

  it("makes a plain container again, and back", async () => {
    let calls: string[] = [];
    let image = OLD;
    await ready((client) => {
      client.reply(/ inspect abc123/, {
        stdout: JSON.stringify([
          {
            Name: "/web",
            Image: OLD,
            State: { Running: true },
            Config: { Image: "nginx", Labels: {} },
          },
        ]),
      });
      client.reply(/image inspect 'nginx' --format/, { stdout: `${NEW}\n` });
      client.reply(/ inspect --format '\{\{\.Image\}\}' web/, (stream) =>
        stream.finish(`${image}\n`),
      );
      calls = engine(client, (method, path) => {
        if (path === "/containers/web/json") return [200, container()];
        if (path.startsWith("/images/")) return [200, { Config: IMAGE_CONFIG }];
        if (path.startsWith("/containers/create")) {
          image = image === OLD ? NEW : OLD;
          return [201, { Id: "f".repeat(64) }];
        }
        return [204, null];
      });
    });
    const res = await server!.request("POST", "/updates/s1/abc123", {
      body: { recreate: true },
    });
    expect(res.body).toMatchObject({ success: true, recreated: true });
    expect(calls).toContain("POST /containers/create?name=web");
    expect(calls).toContain(`POST /networks/back/connect`);
    expect(calls).toContain(`POST /containers/${"f".repeat(64)}/start`);
    expect(calls.at(-1)).toBe(`DELETE /containers/${"c".repeat(64)}`);
    // Env values travel inside the request on stdin, never in a command.
    expect(argv()).not.toContain("TOKEN=x");

    const back = await server!.request("POST", "/rollbacks/s1/web/restore");
    expect(back.body.success).toBe(true);
    expect(await rollbacks()).toEqual([]);
  });

  it("puts the old container back when the new one fails", async () => {
    let calls: string[] = [];
    await ready((client) => {
      client.reply(/ inspect abc123/, {
        stdout: JSON.stringify([
          { Name: "/web", Image: OLD, Config: { Image: "nginx" } },
        ]),
      });
      client.reply(/image inspect 'nginx' --format/, { stdout: `${NEW}\n` });
      client.reply(/ inspect --format '\{\{\.Image\}\}' web/, {
        stdout: `${OLD}\n`,
      });
      calls = engine(client, (_method, path) => {
        if (path.endsWith("/json")) {
          return path.startsWith("/images/")
            ? [200, { Config: IMAGE_CONFIG }]
            : [200, container()];
        }
        if (path.startsWith("/containers/create")) {
          return [500, { message: "no such network" }];
        }
        return [204, null];
      });
    });
    const res = await server!.request("POST", "/updates/s1/abc123", {
      body: { recreate: true },
    });
    expect(res.status).toBeGreaterThanOrEqual(422);
    expect(calls).toContain(
      `POST /containers/${"c".repeat(64)}/rename?name=web`,
    );
    expect(calls.at(-1)).toBe(`POST /containers/${"c".repeat(64)}/start`);
    // Nothing changed, so no old image stays behind.
    expect(argv()).toContain("image rm 'termix-rollback/web-");
    expect(await rollbacks()).toEqual([]);
    expect(await rollbacks()).toEqual([]);
  });
});

/** A plain running container whose update goes wrong where `answer` says. */
async function plainHost(
  answer: (method: string, path: string) => [number, unknown] | null,
  inspected: { stdout: string; code?: number } = { stdout: `${NEW}\n` },
) {
  let calls: string[] = [];
  await ready((client) => {
    client.reply(/ inspect abc123/, {
      stdout: JSON.stringify([
        {
          Name: "/web",
          Image: OLD,
          State: { Running: true },
          Config: { Image: "nginx" },
        },
      ]),
    });
    client.reply(/image inspect 'nginx' --format/, inspected);
    client.reply(/ inspect --format '\{\{\.Image\}\}' web/, {
      stdout: `${OLD}\n`,
    });
    calls = engine(client, (method, path) => {
      const own = answer(method, path);
      if (own) return own;
      if (path.startsWith("/images/")) return [200, { Config: IMAGE_CONFIG }];
      if (path === "/containers/web/json") return [200, container()];
      if (path.startsWith("/containers/create")) {
        return [201, { Id: "f".repeat(64) }];
      }
      return [204, null];
    });
  });
  const res = await server!.request("POST", "/updates/s1/abc123", {
    body: { recreate: true },
  });
  return { res, calls };
}

describe("a failed update leaves the old container running", () => {
  const id = "c".repeat(64);
  const startOld = `POST /containers/${id}/start`;

  it("does not touch the container when the pull fails", async () => {
    let calls: string[] = [];
    await ready((client) => {
      composeHost(client);
      client.reply(/ inspect abc123/, {
        stdout: JSON.stringify([
          { Name: "/web", Image: OLD, Config: { Image: "nginx" } },
        ]),
      });
      client.reply(/ pull 'nginx'/, { stdout: "no space left", code: 1 });
      calls = engine(client, () => [204, null]);
    });
    const res = await server!.request("POST", "/updates/s1/abc123", {
      body: { recreate: true },
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("no space left");
    expect(calls).toEqual([]);
  });

  it("does not run up when the compose pull fails", async () => {
    await ready((client) => {
      composeHost(client);
      client.reply(/compose .* pull app/, { stdout: "denied", code: 1 });
    });
    const res = await server!.request("POST", "/updates/s1/abc123");
    expect(res.status).toBe(422);
    expect(argv()).not.toMatch(/ up /);
    expect(await rollbacks()).toEqual([]);
  });

  it("puts the old image back when compose cannot start the new one", async () => {
    await ready((client) => {
      let current = OLD;
      composeHost(client);
      client.reply(/ inspect --format '\{\{\.Image\}\}' web/, (stream) =>
        stream.finish(`${current}\n`),
      );
      client.reply(/compose .* up -d app/, (stream) => {
        current = NEW;
        stream.finish("exec format error", 1);
      });
      client.reply(/compose .* up -d --no-deps --force-recreate/, (stream) => {
        current = OLD;
        stream.finish("back");
      });
    });
    const res = await server!.request("POST", "/updates/s1/abc123");
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("exec format error");
    expect(res.body.error).toContain("back on its old image");
    expect(argv()).toContain(`image tag '${OLD}' 'nginx:1'`);
    expect(await rollbacks()).toEqual([]);
  });

  it("keeps a way back when the old image cannot be started either", async () => {
    await ready((client) => {
      let current = OLD;
      composeHost(client);
      client.reply(/ inspect --format '\{\{\.Image\}\}' web/, (stream) =>
        stream.finish(`${current}\n`),
      );
      client.reply(/compose .* up -d/, (stream) => {
        current = NEW;
        stream.finish("port is already allocated", 1);
      });
    });
    const res = await server!.request("POST", "/updates/s1/abc123");
    expect(res.body.error).toContain("could not be put back");
    expect(await rollbacks()).toHaveLength(1);
  });

  it("leaves a stopped compose service stopped", async () => {
    await ready((client) => {
      composeHost(client);
      client.reply(/ inspect abc123/, {
        stdout: JSON.stringify([
          {
            Name: "/web",
            Image: OLD,
            State: { Running: false },
            Config: { Image: "nginx:1", Labels: LABELS },
          },
        ]),
      });
    });
    await server!.request("POST", "/updates/s1/abc123");
    expect(argv()).toContain("up --no-start app");
    expect(argv()).not.toContain("up -d app");
  });

  it("starts it again when it cannot be renamed", async () => {
    const { res, calls } = await plainHost((_method, path) =>
      path.includes("/rename") ? [409, { message: "name in use" }] : null,
    );
    expect(res.status).toBe(422);
    expect(res.body.error).toBe("name in use");
    expect(calls.at(-1)).toBe(startOld);
    expect(calls).not.toContain("POST /containers/create?name=web");
  });

  it("starts it again when the new one does not start", async () => {
    const { res, calls } = await plainHost((_method, path) =>
      path === `/containers/${"f".repeat(64)}/start`
        ? [500, { message: "port is already allocated" }]
        : null,
    );
    expect(res.body.error).toBe("port is already allocated");
    expect(calls.slice(-3)).toEqual([
      `DELETE /containers/${"f".repeat(64)}?force=true`,
      `POST /containers/${id}/rename?name=web`,
      startOld,
    ]);
  });

  it("still tries the old one when a recovery step fails", async () => {
    const { res, calls } = await plainHost((method, path) => {
      if (path.startsWith("/containers/create")) {
        return [500, { message: "no such network" }];
      }
      if (path.includes("rename?name=web") && !path.includes("termix-old")) {
        return [500, { message: "busy" }];
      }
      return method === "DELETE" ? [500, { message: "busy" }] : null;
    });
    expect(calls.at(-1)).toBe(startOld);
    expect(res.body.error).toContain("no such network");
    expect(res.body.error).toContain(`web-termix-old-cccccc`);
  });

  it("does not stop it when the new image cannot be read", async () => {
    const { res, calls } = await plainHost(() => null, {
      stdout: "No such image",
      code: 1,
    });
    expect(res.status).toBe(422);
    expect(calls).toEqual([]);
  });
});
