import { afterEach, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "../server.js";

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const LEVELS = ["connect", "view", "edit", "manage"];

/** The host is shared with the caller at this level, or not at all. */
async function sharedAt(level: string | null, hosts = [7]) {
  server = await startServer({ hosts });
  server.mock.ctx.hosts.checkAccess = async (_id, wanted) => ({
    hasAccess:
      level !== null &&
      LEVELS.indexOf(wanted as string) <= LEVELS.indexOf(level),
    isOwner: false,
    isShared: true,
  });
  const ssh = vi.spyOn(server.mock.ctx.ssh, "withConnection");
  return { server, ssh };
}

describe("who may update and restart a host", () => {
  it.each([null, "connect", "view"])(
    "refuses someone with %s access before it reaches the host",
    async (level) => {
      const { server: s, ssh } = await sharedAt(level);
      for (const action of ["updates", "restart", "shutdown"]) {
        const run = await s.request("POST", "/upkeep/runs", {
          body: { action, hostIds: [7] },
        });
        expect(run.status).toBe(403);
      }
      const check = await s.request("POST", "/upkeep/check/7", { body: {} });
      expect(check.status).toBe(403);
      expect(ssh).not.toHaveBeenCalled();
    },
  );

  it("takes edit access, and shows the run only to who started it", async () => {
    const { server: s, ssh } = await sharedAt("edit");
    ssh.mockRejectedValue(new Error("No route to host"));
    const check = await s.request("POST", "/upkeep/check/7", { body: {} });
    expect(check).toMatchObject({
      status: 200,
      body: { problem: "unreachable", error: "No route to host" },
    });
    const started = await s.request("POST", "/upkeep/runs", {
      body: { action: "restart", hostIds: [7, 7] },
    });
    expect(started.status).toBe(202);
    const path = `/upkeep/runs/${started.body.runId}`;
    await vi.waitFor(async () => {
      const run = await s.request("GET", path);
      expect(run.body).toMatchObject({
        action: "restart",
        state: "done",
        hosts: [{ hostId: 7, state: "failed", problem: "unreachable" }],
      });
      expect(run.body.hosts).toHaveLength(1);
    });
    const other = await s.request("GET", path, { user: "user-2" });
    expect(other.status).toBe(404);
  });

  it("starts nothing when one of the hosts is refused", async () => {
    const { server: s, ssh } = await sharedAt("edit", [7, 8]);
    s.mock.ctx.hosts.checkAccess = async (id) => ({
      hasAccess: id === 7,
      isOwner: id === 7,
      isShared: false,
    });
    const run = await s.request("POST", "/upkeep/runs", {
      body: { action: "shutdown", hostIds: [7, 8] },
    });
    expect(run.status).toBe(403);
    expect(ssh).not.toHaveBeenCalled();
  });
});

describe("what a run takes", () => {
  it.each([
    [{ action: "reboot", hostIds: [7] }],
    [{ action: "restart", hostIds: [] }],
    [{ action: "restart", hostIds: ["7; rm"] }],
    [{ action: "restart", hostIds: [-1] }],
    [
      {
        action: "restart",
        hostIds: Array.from({ length: 201 }, (_, i) => i + 1),
      },
    ],
    [{ action: "restart", hostIds: [7], sudoPasswords: { 7: "a\nb" } }],
    [{ action: "restart", hostIds: [7], sudoPasswords: { 7: { a: 1 } } }],
    [{}],
  ])("refuses %j", async (body) => {
    const { server: s, ssh } = await sharedAt("manage");
    expect((await s.request("POST", "/upkeep/runs", { body })).status).toBe(
      400,
    );
    expect(ssh).not.toHaveBeenCalled();
  });
});
