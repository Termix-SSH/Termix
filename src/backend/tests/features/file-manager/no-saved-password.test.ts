import { afterEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./helpers.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const host = {
  id: 1,
  ip: "10.0.0.1",
  port: 22,
  username: "tester",
  userId: "user-1",
  authType: "password",
};

describe("files on a host with no saved password", () => {
  it("asks for the login", async () => {
    server = await startServer({ sshHosts: [host] });
    vi.spyOn(server.mock.ctx.ssh, "prepare").mockResolvedValue({
      config: {},
      outcome: {
        status: "error",
        code: "missing-secret",
        askable: true,
        message: "needs a password",
      },
    } as never);

    const response = await server.request("POST", "/connect", {
      body: {
        sessionId: "s1",
        hostId: 1,
        ip: host.ip,
        port: 22,
        username: "tester",
      },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "auth_required",
      reason: "missing_secret",
    });
  });
});
