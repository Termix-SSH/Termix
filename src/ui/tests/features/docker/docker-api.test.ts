import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const { client } = vi.hoisted(() => ({
  client: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePluginApi: () => client,
}));

import { DockerApiError, useDockerApi } from "@/features/docker/docker-api";

const api = () => renderHook(() => useDockerApi()).result.current;

beforeEach(() => {
  for (const call of Object.values(client)) {
    call.mockReset();
    call.mockResolvedValue({ data: { ok: true } });
  }
});

describe("docker api", () => {
  it("gives slow work fifteen minutes", async () => {
    const docker = api();
    await docker.updateContainer("s", "c", true);
    await docker.updateContainer("s", "c");
    await docker.pruneDisk("s", "unused-images", ["a"]);
    await docker.resourceAction("s", "pull-image" as never, { image: "a" });
    await docker.createContainer("s", { spec: {} as never, start: true });
    await docker.restoreRollback("s", "old");
    await docker.pullStackGit("s", "web", { target: "t", local: "keep" });
    for (const [, , options] of client.post.mock.calls) {
      expect(options).toEqual({ timeout: 900_000 });
    }
    expect(client.post.mock.calls.map(([url]) => url)).toEqual([
      "/updates/s/c",
      "/updates/s/c",
      "/disk/s/prune",
      "/resources/s/pull-image",
      "/create/s",
      "/rollbacks/s/old/restore",
      "/stacks/s/web/git/pull",
    ]);
    // Only an explicit yes recreates a container that compose doesn't own.
    expect(client.post.mock.calls[0][1]).toEqual({ recreate: true });
    expect(client.post.mock.calls[1][1]).toEqual({});
  });

  it("reads and changes containers, images and stacks", async () => {
    const docker = api();
    await docker.listContainers("s");
    await docker.logs("s", "c", { tail: 5 });
    await docker.imageDefaults("s", "nginx");
    await docker.stackLogs("s", "web", { service: "db" });
    await docker.inspectResource("s", "volume" as never, "data");
    expect(client.get.mock.calls).toEqual([
      ["/containers/s", { params: { all: true } }],
      ["/containers/s/c/logs", { params: { tail: 5 } }],
      ["/image-defaults/s", { params: { image: "nginx" } }],
      ["/stacks/s/web/logs", { params: { service: "db" } }],
      ["/inspect/s/volume", { params: { name: "data" } }],
    ]);
    await docker.removeContainer("s", "c", true);
    await docker.logOut("s", "ghcr.io");
    await docker.forgetRollback("s", "old");
    expect(client.delete.mock.calls).toEqual([
      ["/containers/s/c/remove", { params: { force: true } }],
      ["/registries/s", { params: { registry: "ghcr.io" } }],
      ["/rollbacks/s/old"],
    ]);
    await docker.saveStackFile("s", "web", "env", "A=1");
    await docker.setRestartPolicy("s", "c", { name: "always" } as never);
    expect(client.put.mock.calls).toEqual([
      ["/stacks/s/web/env", { content: "A=1" }],
      ["/containers/s/c/restart-policy", { restart: { name: "always" } }],
    ]);
    await docker.saveStackGit("s", "web", { checkUpdates: true });
    expect(client.patch).toHaveBeenCalledWith("/stacks/s/web/git", {
      checkUpdates: true,
    });
  });

  it("asks for a second factor instead of failing the connect", async () => {
    client.post.mockRejectedValueOnce({
      response: {
        status: 403,
        data: { requestTab: "connect-verify", requestKind: "verify" },
      },
    });
    expect(await api().connect("s", 1)).toEqual({ status: "verify_required" });
    client.post.mockRejectedValueOnce({
      response: { status: 403, data: { error: "Denied" } },
    });
    await expect(api().connect("s", 1)).rejects.toThrow("Denied");
  });

  it("carries the server's words, status and logs in the error", async () => {
    client.post.mockRejectedValueOnce({
      response: {
        status: 500,
        data: { message: "Port in use", containerId: "abc" },
      },
    });
    const error = await api()
      .createContainer("s", { spec: {} as never, start: true })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DockerApiError);
    expect(error).toMatchObject({
      message: "Port in use",
      status: 500,
      containerId: "abc",
    });
    client.get.mockRejectedValueOnce("odd");
    await expect(api().listImages("s")).rejects.toThrow(
      "Failed to list images",
    );
  });
});
