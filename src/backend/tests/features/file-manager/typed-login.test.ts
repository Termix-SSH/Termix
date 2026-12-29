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
  password: "saved",
};

async function connectWith(body: Record<string, unknown>) {
  server = await startServer({ sshHosts: [host] });
  const prepare = vi.spyOn(server.mock.ctx.ssh, "prepare").mockResolvedValue({
    config: {},
    outcome: { status: "error", code: "failed", message: "stop here" },
  } as never);
  await server.request("POST", "/connect", {
    body: {
      sessionId: "s1",
      hostId: 1,
      ip: host.ip,
      port: 22,
      username: "tester",
      credentialId: 5,
      ...body,
    },
  });
  return prepare.mock.calls[0]?.[0];
}

describe("files login typed at the prompt", () => {
  it("is used instead of the saved credential", async () => {
    const target = await connectWith({
      password: "typed",
      authType: "password",
      userTypedLogin: true,
    });
    expect(target?.password).toBe("typed");
  });

  it("is not assumed for a password the client had on hand", async () => {
    const target = await connectWith({ password: "stale" });
    expect(target?.password).toBe("saved");
  });
});
