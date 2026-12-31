import { afterEach, describe, expect, it, vi } from "vitest";
import {
  compareDigests,
  composeTargetOf,
  parseRepoDigests,
} from "../../../features/docker/updates.js";
import { dockerClient, startServer, type TestServer } from "./server.js";

const self = vi.hoisted(() => ({ runsTermix: vi.fn(() => false) }));
vi.mock("../../../features/docker/self.js", async (original) => ({
  ...(await original<object>()),
  ...self,
}));

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const COMPOSE_LABELS = {
  "com.docker.compose.project": "blog",
  "com.docker.compose.service": "app",
  "com.docker.compose.project.working_dir": "/opt/stacks/blog",
  "com.docker.compose.project.config_files": "/opt/stacks/blog/compose.yaml",
};

async function ready(setup: (client: ReturnType<typeof dockerClient>) => void) {
  const client = dockerClient();
  setup(client);
  server = await startServer({ client });
  await server.request("POST", "/ssh/connect", {
    body: { sessionId: "s1", hostId: 7 },
  });
  return server;
}

describe("update helpers", () => {
  it("reads repo digests", () => {
    expect(parseRepoDigests('["nginx@sha256:aaa","x@sha256:bbb"]')).toEqual([
      "sha256:aaa",
      "sha256:bbb",
    ]);
    expect(parseRepoDigests("null")).toEqual([]);
    expect(parseRepoDigests("nope")).toEqual([]);
  });

  it("compares the local digests with the registry", () => {
    expect(compareDigests(["sha256:a"], "sha256:a\n").status).toBe("current");
    expect(compareDigests(["sha256:a"], "sha256:b").status).toBe("update");
    expect(compareDigests([], "sha256:b").status).toBe("unknown");
    expect(compareDigests(["sha256:a"], "garbage").status).toBe("unknown");
  });

  it("finds the compose service of a container", () => {
    expect(composeTargetOf(COMPOSE_LABELS)).toMatchObject({
      project: "blog",
      service: "app",
    });
    expect(composeTargetOf({})).toBeNull();
    expect(
      composeTargetOf({
        ...COMPOSE_LABELS,
        "com.docker.compose.service": "a;rm -rf /",
      }),
    ).toBeNull();
    expect(
      composeTargetOf({
        ...COMPOSE_LABELS,
        "com.docker.compose.project.working_dir": "relative",
      }),
    ).toBeNull();
  });
});

describe("update routes", () => {
  it("marks images with a newer digest and keeps the rest current", async () => {
    await ready((client) => {
      client.reply(/ps -a --format '\{\{\.Image\}\}'/, {
        stdout: "nginx:latest\nredis:7\nsha256:abc\n",
      });
      client.reply(/image inspect 'nginx:latest'/, {
        stdout: '["nginx@sha256:old"]',
      });
      client.reply(/image inspect 'redis:7'/, {
        stdout: '["redis@sha256:same"]',
      });
      client.reply(/imagetools inspect 'nginx:latest'/, {
        stdout: "sha256:new\n",
      });
      client.reply(/imagetools inspect 'redis:7'/, { stdout: "sha256:same\n" });
    });
    const res = await server!.request("GET", "/updates/s1");
    expect(res.status).toBe(200);
    expect(res.body.images["nginx:latest"].status).toBe("update");
    expect(res.body.images["redis:7"].status).toBe("current");
    expect(res.body.images["sha256:abc"].status).toBe("pinned");
  });

  it("reports unknown when the registry cannot be reached", async () => {
    await ready((client) => {
      client.reply(/ps -a --format '\{\{\.Image\}\}'/, { stdout: "nginx\n" });
      client.reply(/image inspect/, { stdout: '["nginx@sha256:a"]' });
      client.reply(/imagetools/, { stdout: "", code: 1 });
    });
    const res = await server!.request("GET", "/updates/s1");
    expect(res.body.images.nginx).toEqual({
      status: "unknown",
      reason: "registry",
    });
  });

  it("names the tool the host needs for the check, and does not keep that", async () => {
    await ready((client) => {
      client.reply(/ps -a --format '\{\{\.Image\}\}'/, {
        stdout: "nginx\nsha256:abc\n",
      });
      client.reply(/image inspect/, { stdout: '["nginx@sha256:a"]' });
      client.reply(/buildx version/, { stdout: "", code: 1 });
    });
    const res = await server!.request("GET", "/updates/s1");
    expect(res.body.images.nginx).toEqual({
      status: "unknown",
      reason: "buildx",
    });
    expect(res.body.images["sha256:abc"].status).toBe("pinned");
    expect(server!.client.commands.join("\n")).not.toContain("imagetools");
    await server!.request("GET", "/updates/s1");
    const probes = server!.client.commands.filter((command) =>
      command.includes("buildx version"),
    );
    expect(probes).toHaveLength(2);
  });

  it("does not ask a registry about an image built on the host", async () => {
    await ready((client) => {
      client.reply(/ps -a --format '\{\{\.Image\}\}'/, { stdout: "mine\n" });
      client.reply(/image inspect/, { stdout: "[]" });
    });
    const res = await server!.request("GET", "/updates/s1");
    expect(res.body.images.mine).toEqual({
      status: "unknown",
      reason: "local",
    });
    expect(server!.client.commands.join("\n")).not.toContain("imagetools");
  });

  it("asks a registry once until the local image changes", async () => {
    await ready((client) => {
      client.reply(/ps -a --format '\{\{\.Image\}\}'/, { stdout: "nginx\n" });
      client.reply(/image inspect/, { stdout: '["nginx@sha256:a"]' });
      client.reply(/imagetools/, { stdout: "warning: x\nsha256:b\n" });
    });
    const asked = () =>
      server!.client.commands.filter((command) =>
        command.includes("imagetools"),
      ).length;
    const first = await server!.request("GET", "/updates/s1");
    expect(first.body.images.nginx.status).toBe("update");
    await server!.request("GET", "/updates/s1");
    expect(asked()).toBe(1);
    server!.client.reply(/image inspect/, { stdout: '["nginx@sha256:b"]' });
    const pulled = await server!.request("GET", "/updates/s1");
    expect(pulled.body.images.nginx.status).toBe("current");
    expect(asked()).toBe(2);
  });

  it("stops asking a registry that limits requests", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `app${i}:1`);
    await ready((client) => {
      client.reply(/ps -a --format '\{\{\.Image\}\}'/, {
        stdout: `${names.join("\n")}\nghcr.io/a/b:1\n`,
      });
      client.reply(/image inspect/, { stdout: '["x@sha256:a"]' });
      client.reply(/imagetools inspect 'app/, {
        stdout: "ERROR: 429 Too Many Requests - toomanyrequests",
        code: 1,
      });
      client.reply(/imagetools inspect 'ghcr/, { stdout: "sha256:a\n" });
    });
    const res = await server!.request("GET", "/updates/s1?refresh=true");
    expect(res.body.images["app19:1"]).toEqual({
      status: "unknown",
      reason: "limit",
    });
    expect(res.body.images["ghcr.io/a/b:1"].status).toBe("current");
    const hub = server!.client.commands.filter((command) =>
      command.includes("imagetools inspect 'app"),
    );
    expect(hub.length).toBeLessThanOrEqual(4);
  });

  it("does not ask a registry about a bare image id", async () => {
    await ready((client) => {
      client.reply(/ps -a --format '\{\{\.Image\}\}'/, {
        stdout: "0123456789ab\n",
      });
    });
    const res = await server!.request("GET", "/updates/s1");
    expect(res.body.images["0123456789ab"]).toEqual({ status: "pinned" });
    expect(server!.client.commands.join("\n")).not.toContain("imagetools");
  });

  it("updates a compose container by pulling and recreating the service", async () => {
    await ready((client) => {
      client.reply(/ inspect abc123/, {
        stdout: JSON.stringify([
          { Config: { Image: "nginx", Labels: COMPOSE_LABELS } },
        ]),
      });
      client.reply(/compose .* pull app/, { stdout: "pulled" });
      client.reply(/compose .* up -d app/, { stdout: "started" });
    });
    const res = await server!.request("POST", "/updates/s1/abc123");
    expect(res.status).toBe(200);
    expect(res.body.recreated).toBe(true);
    const commands = server!.client.commands.join("\n");
    expect(commands).toContain("cd '/opt/stacks/blog'");
    expect(commands).toContain("-p blog -f '/opt/stacks/blog/compose.yaml'");
    expect(commands).toContain("up -d app");
  });

  it("only pulls the image of a container outside compose", async () => {
    await ready((client) => {
      client.reply(/ inspect abc123/, {
        stdout: JSON.stringify([{ Config: { Image: "nginx", Labels: {} } }]),
      });
      client.reply(/ pull 'nginx'/, { stdout: "pulled" });
    });
    const res = await server!.request("POST", "/updates/s1/abc123");
    expect(res.body).toMatchObject({ success: true, recreated: false });
  });

  it("returns the compose output when the update fails", async () => {
    await ready((client) => {
      client.reply(/ inspect abc123/, {
        stdout: JSON.stringify([
          { Config: { Image: "nginx", Labels: COMPOSE_LABELS } },
        ]),
      });
      client.reply(/compose .* pull app/, { stdout: "denied", code: 1 });
    });
    const res = await server!.request("POST", "/updates/s1/abc123");
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("denied");
  });

  it("never updates the container Termix runs in", async () => {
    self.runsTermix.mockReturnValueOnce(true);
    await ready((client) => {
      client.reply(/ inspect abc123/, {
        stdout: JSON.stringify([
          { Id: "abc123", Config: { Image: "termix", Labels: COMPOSE_LABELS } },
        ]),
      });
    });
    const res = await server!.request("POST", "/updates/s1/abc123");
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("Termix runs here");
    expect(server!.client.commands.join("\n")).not.toMatch(/ pull | up /);
  });

  it("marks that container in the list", async () => {
    self.runsTermix.mockImplementationOnce(() => true);
    await ready((client) => {
      client.reply(/ ps -a /, {
        stdout: [
          '{"ID":"abc123","Names":"termix","State":"running"}',
          '{"ID":"def456","Names":"web","State":"running"}',
        ].join("\n"),
      });
    });
    const res = await server!.request("GET", "/containers/s1");
    expect(res.body[0]).toMatchObject({ self: true });
    expect(res.body[1].self).toBeUndefined();
  });

  it("refuses an invalid container id", async () => {
    await ready(() => {});
    const res = await server!.request("POST", "/updates/s1/a;b");
    expect(res.status).toBe(400);
  });
});
