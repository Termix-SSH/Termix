import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./helpers.js";

let server: TestServer;

beforeEach(async () => {
  server = await startServer();
});

afterEach(async () => {
  await server.close();
});

describe("recent/pinned/shortcuts", () => {
  it("round-trips a recent file", async () => {
    server.db.sqlite.exec("INSERT INTO ssh_data (id) VALUES (1)");

    const add = await server.request("POST", "/recent", {
      body: { hostId: 1, path: "/etc/hosts", name: "hosts" },
    });
    expect(add.status).toBe(200);

    const list = await server.request("GET", "/recent?hostId=1");
    expect(list.status).toBe(200);
    expect(list.body).toEqual([
      expect.objectContaining({ name: "hosts", path: "/etc/hosts" }),
    ]);
  });

  it("refuses to pin the same path twice", async () => {
    server.db.sqlite.exec("INSERT INTO ssh_data (id) VALUES (1)");

    const first = await server.request("POST", "/pinned", {
      body: { hostId: 1, path: "/var/log", name: "logs" },
    });
    expect(first.status).toBe(200);

    const second = await server.request("POST", "/pinned", {
      body: { hostId: 1, path: "/var/log", name: "logs" },
    });
    expect(second.status).toBe(409);
  });
});

describe("file-manager.use", () => {
  it("refuses every route without it", async () => {
    await server.close();
    server = await startServer({ permissions: [] });

    for (const [method, path] of [
      ["GET", "/status?sessionId=x"],
      ["POST", "/connect"],
      ["GET", "/recent?hostId=1"],
      ["POST", "/recent"],
      ["GET", "/pinned?hostId=1"],
      ["POST", "/pinned"],
      ["GET", "/shortcuts?hostId=1"],
      ["POST", "/shortcuts"],
      ["GET", "/activeTransfers"],
    ] as const) {
      const res = await server.request(method, path, {
        body: { hostId: 1, path: "/tmp", name: "tmp" },
      });
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.required).toBe("file-manager.use");
    }
  });
});

describe("connecting to a host with a connect rule", () => {
  it("connects as the person and passes on that it waits for a factor", async () => {
    await server.close();
    server = await startServer({
      sshHosts: [
        {
          id: 7,
          userId: "user-1",
          name: "seven",
          ip: "10.0.0.7",
          port: 22,
          username: "root",
          authType: "password",
          password: "pw",
        } as never,
      ],
    });
    const prepare = vi.fn(async () => ({
      config: {},
      outcome: {
        status: "error",
        code: "access-required",
        message: "Verify first",
        requestTab: "connect-verify",
        requestKind: "verify",
      },
    }));
    Object.assign(server.mock.ctx.ssh, { prepare });
    const res = await server.request("POST", "/connect", {
      body: {
        sessionId: "s1",
        hostId: 7,
        ip: "10.0.0.7",
        port: 22,
        username: "root",
      },
    });
    expect(prepare).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ interactive: true }),
    );
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({
      error: "Verify first",
      code: "access-required",
      requestTab: "connect-verify",
      requestKind: "verify",
    });
  });
});

describe("connecting to a host with port knocking", () => {
  it("passes the saved knock sequence on to the connection", async () => {
    await server.close();
    const knocks = [
      { port: 7101, protocol: "tcp" },
      { port: 7102, protocol: "tcp" },
    ];
    server = await startServer({
      sshHosts: [
        {
          id: 8,
          userId: "user-1",
          name: "eight",
          ip: "10.0.0.8",
          port: 2203,
          username: "root",
          authType: "password",
          password: "pw",
          portKnockSequence: knocks,
        } as never,
      ],
    });
    const prepare = vi.fn(async () => ({
      config: {},
      outcome: { status: "error", code: "failed", message: "stop here" },
    }));
    Object.assign(server.mock.ctx.ssh, { prepare });
    await server.request("POST", "/connect", {
      body: {
        sessionId: "s2",
        hostId: 8,
        ip: "10.0.0.8",
        port: 2203,
        username: "root",
      },
    });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({ portKnockSequence: knocks }),
      expect.anything(),
    );
  });
});
