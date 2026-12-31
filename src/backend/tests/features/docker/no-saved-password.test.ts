import { afterEach, describe, expect, it } from "vitest";
import { startServer, type TestServer } from "./server.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

describe("docker on a host with no saved password", () => {
  it("asks for the login", async () => {
    server = await startServer();
    server.mock.ctx.ssh.connect = (async () => {
      throw Object.assign(new Error("needs a password"), {
        outcome: {
          status: "error",
          code: "missing-secret",
          askable: true,
          message: "needs a password",
        },
      });
    }) as never;

    const response = await server.request("POST", "/ssh/connect", {
      body: { sessionId: "s1", hostId: 7 },
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "auth_required",
      reason: "missing_secret",
    });
  });
});
