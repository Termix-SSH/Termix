import { afterEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./helpers.js";

const saved = {
  id: 1,
  ip: "10.0.0.1",
  port: 2222,
  username: "root",
  userId: "owner",
  authType: "password",
  password: "lent",
  loginLent: true,
  jumpHosts: [{ hostId: 5 }],
};

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

/** What /connect asked core to dial for a body. */
async function dialed(body: Record<string, unknown>) {
  server = await startServer({ sshHosts: [saved] });
  const prepare = vi
    .spyOn(server.mock.ctx.ssh, "prepare")
    .mockRejectedValue(new Error("stop here"));
  await fetch(`${server.baseUrl}/connect`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-user": "user-1" },
    body: JSON.stringify({
      sessionId: "s1",
      username: "root",
      port: 22,
      ...body,
    }),
  });
  return prepare.mock.calls[0][0] as unknown as Record<string, unknown>;
}

describe("GHSA-q378-6h76-7mrv a saved host is reached as it is saved", () => {
  it.each([{}, { password: "typed" }])(
    "ignores a route the client sent (%o)",
    async (login) => {
      const target = await dialed({
        hostId: 1,
        ip: "10.0.0.1",
        jumpHosts: [{ hostId: 66 }],
        useSocks5: true,
        socks5Host: "203.0.113.9",
        socks5Port: 1080,
        ...login,
      });
      expect(target).toMatchObject({
        ip: "10.0.0.1",
        port: 2222,
        jumpHosts: [{ hostId: 5 }],
      });
      expect(target.useSocks5).toBeFalsy();
      expect(target.socks5Host).toBeFalsy();
    },
  );
});

describe("GHSA-99c3-w4xg-q9hj an id the user cannot use", () => {
  it("is treated as a host that is not saved", async () => {
    const target = await dialed({
      hostId: 9,
      ip: "198.51.100.4",
      password: "mine",
    });
    expect(target.ip).toBe("198.51.100.4");
    expect(target.id || 0).toBe(0);
  });
});
