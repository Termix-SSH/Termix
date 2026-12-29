import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

vi.mock("../../logging/logger.js", () => ({
  databaseLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  systemLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () =>
        (req: express.Request, res: express.Response, next: () => void) => {
          const user = req.header("x-user");
          if (!user) return res.status(401).json({ error: "no" });
          (req as unknown as { userId: string }).userId = user;
          next();
        },
    }),
  },
}));

vi.mock("../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async () => ({ hasAccess: true }),
      hasPermission: async (userId: string) => userId === "alice",
    }),
  },
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentOperationRepository: () => ({
    insertRun: async () => {},
    updateRunFrom: async () => true,
  }),
}));

const { eventsRouter, jobsRouter } = await import("../../jobs/jobs-routes.js");
const { jobs } = await import("../../jobs/jobs.js");

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/jobs", jobsRouter);
  app.use("/events", eventsRouter);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Opens a stream and collects its text until stopped. */
function openStream(user: string, topics = "jobs") {
  const controller = new AbortController();
  let text = "";
  const ready = fetch(`${baseUrl}/events?topics=${topics}`, {
    headers: { "x-user": user },
    signal: controller.signal,
  }).then(async (response) => {
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          text += decoder.decode(value, { stream: true });
        }
      } catch {
        // Aborted.
      }
    })();
    return response;
  });
  return {
    ready,
    text: () => text,
    close: () => controller.abort(),
  };
}

async function until(check: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("jobs routes", () => {
  it("lists only the caller's jobs", async () => {
    const handle = jobs.start({
      ownerId: "alice",
      kind: "file-copy",
      featureId: "file-manager",
      title: { key: "jobs.title.copying", params: { name: "a.txt" } },
    });
    const mine = await fetch(`${baseUrl}/jobs`, {
      headers: { "x-user": "alice" },
    }).then((r) => r.json());
    expect(mine.jobs.map((job: { id: string }) => job.id)).toContain(handle.id);
    const theirs = await fetch(`${baseUrl}/jobs`, {
      headers: { "x-user": "bob" },
    }).then((r) => r.json());
    expect(theirs.jobs).toEqual([]);
  });

  it("answers 404 when someone else tries to stop a job", async () => {
    const stop = vi.fn();
    const handle = jobs.start({
      ownerId: "alice",
      kind: "file-copy",
      featureId: "file-manager",
      title: { key: "jobs.title.copying", params: { name: "b.txt" } },
      stop,
    });
    const response = await fetch(`${baseUrl}/jobs/${handle.id}/stop`, {
      method: "POST",
      headers: { "x-user": "bob" },
    });
    expect(response.status).toBe(404);
    expect(stop).not.toHaveBeenCalled();
    const ok = await fetch(`${baseUrl}/jobs/${handle.id}/stop`, {
      method: "POST",
      headers: { "x-user": "alice" },
    });
    expect(ok.status).toBe(200);
    expect(stop).toHaveBeenCalledOnce();
  });

  it("sets the speed of a running transfer", async () => {
    const setSpeedLimit = vi.fn();
    const handle = jobs.start({
      ownerId: "alice",
      kind: "file-copy",
      featureId: "file-manager",
      title: { key: "jobs.title.copying", params: { name: "s.txt" } },
      setSpeedLimit,
    });
    const send = (user: string, limit: unknown, id = handle.id) =>
      fetch(`${baseUrl}/jobs/${id}/speed`, {
        method: "POST",
        headers: { "x-user": user, "content-type": "application/json" },
        body: JSON.stringify({ limit }),
      }).then((res) => res.status);
    expect(await send("alice", 1000)).toBe(409);
    handle.update({ canLimitSpeed: true });
    expect(await send("bob", 1000)).toBe(404);
    expect(await send("alice", 1000, "nope")).toBe(404);
    for (const bad of [-1, 1.5, "1000", {}, true])
      expect(await send("alice", bad), String(bad)).toBe(400);
    expect(await send("alice", 1000)).toBe(200);
    expect(await send("alice", null)).toBe(200);
    expect(setSpeedLimit.mock.calls).toEqual([[1000], [null]]);
  });

  it("needs a signed in user", async () => {
    expect((await fetch(`${baseUrl}/jobs`)).status).toBe(401);
    expect((await fetch(`${baseUrl}/events`)).status).toBe(401);
  });

  it("shows a job in a second window of the same user and never to another user", async () => {
    const first = openStream("alice");
    const second = openStream("alice");
    const other = openStream("bob");
    await Promise.all([first.ready, second.ready, other.ready]);
    await until(
      () =>
        first.text().includes("jobs-snapshot") &&
        second.text().includes("jobs-snapshot") &&
        other.text().includes("jobs-snapshot"),
    );

    const handle = jobs.start({
      ownerId: "alice",
      kind: "file-copy",
      featureId: "file-manager",
      title: {
        key: "jobs.title.copying",
        params: { name: "secret-plans.zip" },
      },
    });
    handle.update({ percent: 40 });
    await until(
      () =>
        first.text().includes(handle.id) && second.text().includes(handle.id),
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(other.text()).not.toContain(handle.id);
    expect(other.text()).not.toContain("secret-plans.zip");
    first.close();
    second.close();
    other.close();
  });

  it("sends the tunnels topic only with the tunnels permission", async () => {
    const { userEvents } = await import("../../http/user-events.js");
    const undo = userEvents.setHello("tunnels", () => [
      { event: "tunnel-statuses", data: {} },
    ]);
    const allowed = openStream("alice", "jobs,tunnels");
    const refused = openStream("bob", "jobs,tunnels");
    await Promise.all([allowed.ready, refused.ready]);
    await until(
      () =>
        allowed.text().includes("tunnel-statuses") &&
        refused.text().includes("jobs-snapshot"),
    );
    expect(refused.text()).not.toContain("tunnel-statuses");
    undo();
    allowed.close();
    refused.close();
  });

  it("sends the alerts topic only with the alerts permission", async () => {
    const { userEvents } = await import("../../http/user-events.js");
    const undo = userEvents.setHello("alerts", () => [
      { event: "unread", data: { count: 3 } },
    ]);
    const allowed = openStream("alice", "alerts,jobs");
    const refused = openStream("bob", "alerts,jobs");
    await Promise.all([allowed.ready, refused.ready]);
    await until(
      () =>
        allowed.text().includes("jobs-snapshot") &&
        refused.text().includes("jobs-snapshot"),
    );
    expect(allowed.text()).toContain("event: unread");
    expect(refused.text()).not.toContain("event: unread");
    undo();
    allowed.close();
    refused.close();
  });
});
