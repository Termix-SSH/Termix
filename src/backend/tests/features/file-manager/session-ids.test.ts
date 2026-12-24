import { afterEach, describe, expect, it, vi } from "vitest";
import type { createSessionStore } from "../../../features/file-manager/session-store.js";

type Store = ReturnType<typeof createSessionStore>;
const made = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("../../../features/file-manager/session-store.js", async (original) => {
  const real =
    await original<
      typeof import("../../../features/file-manager/session-store.js")
    >();
  return {
    ...real,
    createSessionStore: (...args: Parameters<typeof createSessionStore>) =>
      (made.store = real.createSessionStore(...args)),
  };
});

import { startServer, type TestServer } from "./helpers.js";

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

async function open() {
  server = await startServer();
  const { sshSessions } = made.store as Store;
  for (const [id, userId] of [
    ["mine", "user-1"],
    ["theirs", "user-2"],
    ["nobody", undefined],
  ] as const) {
    sshSessions[id] = {
      userId,
      isConnected: true,
      lastActive: 0,
      activeOperations: 0,
      client: { end() {}, destroy() {}, exec() {} },
    } as unknown as Store["sshSessions"][string];
  }
  return { server, sshSessions };
}

describe("a request that names two sessions", () => {
  it.each([
    ["/search", { path: "/", query: "a", mode: "names" }],
    ["/follow", { path: "/etc/hosts" }],
    ["/listTree", { path: "/" }],
    ["/hashFiles", { paths: ["/etc/hosts"] }],
    ["/findBytes", { path: "/etc/hosts", text: "a" }],
    ["/checksum", { path: "/etc/hosts" }],
  ])(
    "is refused by %s when one belongs to another user",
    async (path, body) => {
      const { server, sshSessions } = await open();
      const answer = await server.request("POST", `${path}?sessionId=mine`, {
        user: "user-1",
        body: { ...body, sessionId: "theirs" },
      });
      expect(answer.status).toBe(403);
      expect(sshSessions.theirs.lastActive).toBe(0);
    },
  );

  it("is refused the other way around too", async () => {
    const { server } = await open();
    const answer = await server.request(
      "GET",
      "/readRange?sessionId=theirs&path=/etc/hosts&offset=0&length=1",
      { user: "user-1" },
    );
    expect(answer.status).toBe(403);
  });

  it("gives nobody a session without an owner", async () => {
    const { server } = await open();
    const answer = await server.request("GET", "/status?sessionId=nobody", {
      user: "user-1",
    });
    expect(answer.status).toBe(403);
  });
});
