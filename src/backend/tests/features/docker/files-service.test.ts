import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { describe, expect, it } from "vitest";
import {
  createDockerFilesService,
  pickHelperImage,
} from "../../../features/docker/files/service.js";
import { containerProtocol } from "../../../features/file-manager/remote-fs/container.js";
import { registerRemoteRoutes } from "../../../features/file-manager/remote-fs/routes.js";
import type { RemoteFs } from "../../../features/file-manager/remote-fs/types.js";
import { FakeClient } from "./fake-ssh.js";

const session = (client: FakeClient, isWindows = false) => ({
  id: "docker-1",
  userId: "user-1",
  hostId: 4,
  client,
  isWindows,
  cli: { runtime: "docker", path: null, sudo: "none" },
});

function service(client: FakeClient, isWindows = false) {
  const open = session(client, isWindows);
  return createDockerFilesService(
    {
      currentActor: () => "user-1",
      hosts: { checkAccess: async () => ({ hasAccess: true }) },
      files: { dataDir: async () => "/nowhere" },
    } as never,
    {
      get: (id: string, userId: string) =>
        id === open.id && userId === open.userId ? open : undefined,
      run: (_s: unknown, work: () => unknown) => work(),
      touch: () => {},
    } as never,
  );
}

const fields = (kind: string, target: string) => ({
  dockerSessionId: "docker-1",
  kind,
  target,
});

describe("opening container files", () => {
  it("prefers a small image that is already there", () => {
    expect(
      pickHelperImage(
        "nginx:1\n<none>:<none>\ndocker.io/library/alpine:3\nbusybox:1\n",
      ),
    ).toBe("busybox:1");
    expect(pickHelperImage("nginx:1\ndocker.io/library/alpine:3\n")).toBe(
      "docker.io/library/alpine:3",
    );
    expect(pickHelperImage("nginx:1\n")).toBe("nginx:1");
    expect(pickHelperImage("<none>:<none>\n\n")).toBeNull();
  });

  it("needs the caller's own session on a Linux host", async () => {
    const client = new FakeClient();
    await expect(
      service(client).open({
        ...fields("container", "web"),
        dockerSessionId: "other",
      }),
    ).rejects.toThrow("session has ended");
    await expect(
      service(client, true).open(fields("container", "web")),
    ).rejects.toThrow("Windows");
    expect(client.commands).toEqual([]);
  });

  it.each([
    ["container", "-rm"],
    ["container", "a b"],
    ["volume", "../x"],
    ["volume", "a:/etc"],
    ["image", "--privileged"],
    ["image", "a$(id)"],
    ["network", "bridge"],
    ["__proto__", "x"],
  ])("refuses a %s called %s", async (kind, target) => {
    const client = new FakeClient();
    await expect(service(client).open(fields(kind, target))).rejects.toThrow(
      "not a container",
    );
    expect(client.commands).toEqual([]);
  });

  it("opens a volume with a helper image, and says when there is none", async () => {
    const client = new FakeClient([[/ images /, { stdout: "busybox:1\n" }]]);
    const opened = await service(client).open(fields("volume", "data"));
    expect(opened.hostId).toBe(4);
    expect(client.commands.some((c) => c.includes("container prune"))).toBe(
      true,
    );

    await expect(
      service(new FakeClient()).open(fields("volume", "data")),
    ).rejects.toThrow("Pull busybox");
    await expect(
      service(
        new FakeClient([
          [/inspect/, { code: 1, stderr: "Error: No such volume: data" }],
        ]),
      ).open(fields("volume", "data")),
    ).rejects.toThrow("volume no longer exists");
  });
});

describe("the Files routes for a container", () => {
  async function serve(providers: string[], open: () => Promise<unknown>) {
    const app = express();
    app.use(express.json());
    const ctx = {
      currentActor: () => "user-1",
      disposables: { add: () => {} },
      services: {
        providers: () => providers,
        get: () => ({ open }),
      },
    } as never;
    registerRemoteRoutes(app, ctx, containerProtocol(ctx));
    const server = http.createServer(app);
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/container`;
    const call = async (path: string, body?: unknown) => {
      const response = await fetch(`${base}${path}`, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, body: await response.json() };
    };
    return { call, close: () => server.close() };
  }

  const fs = {
    closed: false,
    close: () => {},
    home: async () => "/",
    list: async () => [],
  } as unknown as RemoteFs;

  it("connects through the Docker service and lists", async () => {
    const web = await serve([""], async () => ({ fs, hostId: 4 }));
    const connected = await web.call("/connect", {
      sessionId: "s1",
      quick: { fields: fields("container", "web") },
    });
    expect(connected.status).toBe(200);
    expect((await web.call("/listFiles?sessionId=s1&path=.")).body).toEqual({
      path: "/",
      files: [],
    });
    // A saved host is not a way in.
    const byHost = await web.call("/connect", { sessionId: "s2", hostId: 4 });
    expect(byHost.status).toBe(400);
    web.close();
  });

  it("says when Docker is off or the user may not use it", async () => {
    const off = await serve([], async () => ({ fs, hostId: 4 }));
    const quick = { sessionId: "s1", quick: { fields: {} } };
    expect((await off.call("/connect", quick)).status).toBe(422);
    off.close();

    const denied = await serve([""], async () => {
      throw Object.assign(new Error("no"), {
        status: 403,
        body: { error: "Insufficient permissions" },
      });
    });
    expect((await denied.call("/connect", quick)).status).toBe(403);
    denied.close();
  });
});
