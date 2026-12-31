import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import { EventEmitter } from "node:events";
import { createMockCtx, type TestDb } from "../../../plugins/sdk/testing.js";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { manifest, createFeatureDb } from "./helpers.js";
import {
  createRunStore,
  hostResult,
  KEEP_RUNS,
} from "../../../features/snippets/runs.js";
import type { ExecOutcome } from "../../../features/snippets/execute-routes.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

function fakeJobs() {
  const started: Record<string, unknown>[] = [];
  const events: string[] = [];
  let stop: (() => void) | undefined;
  return {
    started,
    events,
    stop: () => stop?.(),
    start(input: Record<string, unknown>) {
      started.push(input);
      stop = input.stop as () => void;
      return {
        id: `job-${started.length}`,
        update: (patch: { progress?: { done: number } }) => {
          if (patch.progress) events.push(`progress:${patch.progress.done}`);
        },
        done: () => events.push("done"),
        fail: (detail: unknown) =>
          events.push(`fail:${JSON.stringify(detail)}`),
        stopped: () => events.push("stopped"),
      };
    },
  };
}

const ctx = {} as PluginContext;
const snippet = { id: 1, name: "Uptime", content: "uptime" };

describe("hostResult", () => {
  it("marks a zero exit as ok and keeps the output", () => {
    expect(
      hostResult({
        status: 200,
        body: { success: true, exitCode: 0, output: "up" },
      }),
    ).toEqual({ state: "ok", exitCode: 0, output: "up", error: null });
  });

  it("marks errors and nonzero exits as failed", () => {
    expect(
      hostResult({ status: 502, body: { error: "unreachable" } }).state,
    ).toBe("failed");
    expect(
      hostResult({ status: 200, body: { success: false, exitCode: 2 } }),
    ).toMatchObject({ state: "failed", exitCode: 2 });
  });
});

describe("createRunStore", () => {
  it("runs every host, reports progress and ends the job", async () => {
    const jobs = fakeJobs();
    const seen: number[] = [];
    const store = createRunStore(async (_ctx, _user, _content, hostId) => {
      seen.push(hostId);
      return {
        status: 200,
        body: { success: true, exitCode: 0, output: "ok" },
      };
    }, jobs as never);
    const { run, done } = store.start(ctx, {
      userId: "u1",
      snippet,
      hosts: [
        { id: 1, name: "a" },
        { id: 2, name: "b" },
      ],
      inputValues: {},
      secretValues: {},
    });
    await done;
    expect(seen.sort()).toEqual([1, 2]);
    expect(run.state).toBe("done");
    expect(run.hosts.map((h) => h.state)).toEqual(["ok", "ok"]);
    expect(jobs.started[0]).toMatchObject({
      ownerId: "u1",
      kind: "snippet-run",
      hostIds: [1, 2],
      persist: true,
    });
    expect(jobs.events.at(-1)).toBe("done");
    expect(store.get("u1", run.id)).toBe(run);
    expect(store.get("u2", run.id)).toBeNull();
    expect(store.list("u2")).toEqual([]);
  });

  it("fails the job when a host fails", async () => {
    const jobs = fakeJobs();
    const store = createRunStore(
      async (_c, _u, _content, hostId): Promise<ExecOutcome> =>
        hostId === 2
          ? { status: 502, body: { error: "unreachable" } }
          : { status: 200, body: { success: true, exitCode: 0, output: "" } },
      jobs as never,
    );
    const { run, done } = store.start(ctx, {
      userId: "u1",
      snippet,
      hosts: [
        { id: 1, name: "a" },
        { id: 2, name: "b" },
      ],
      inputValues: {},
      secretValues: {},
    });
    await done;
    expect(run.hosts[1]).toMatchObject({
      state: "failed",
      error: "unreachable",
    });
    expect(jobs.events.at(-1)).toContain("snippetRunFailed");
  });

  it("skips hosts that have not started when stopped", async () => {
    const jobs = fakeJobs();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const store = createRunStore(async () => {
      await gate;
      return { status: 200, body: { success: true, exitCode: 0 } };
    }, jobs as never);
    const hosts = Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      name: `h${i}`,
    }));
    const { run, done } = store.start(ctx, {
      userId: "u1",
      snippet,
      hosts,
      inputValues: {},
      secretValues: {},
    });
    jobs.stop();
    release();
    await done;
    expect(run.state).toBe("stopped");
    expect(run.hosts.filter((h) => h.state === "skipped")).toHaveLength(2);
    expect(jobs.events.at(-1)).toBe("stopped");
  });

  it("keeps only the newest runs", async () => {
    const store = createRunStore(
      async () => ({ status: 200, body: { success: true } }),
      fakeJobs() as never,
    );
    for (let i = 0; i < KEEP_RUNS + 3; i++) {
      await store.start(ctx, {
        userId: "u1",
        snippet,
        hosts: [{ id: 1, name: "a" }],
        inputValues: {},
        secretValues: {},
      }).done;
    }
    expect(store.list("u1")).toHaveLength(KEEP_RUNS);
  });
});

let db: TestDb | null = null;
afterEach(() => {
  db?.close();
  db = null;
});

function fakeSshClient() {
  const client = new EventEmitter() as EventEmitter & {
    exec: (
      command: string,
      cb: (err: Error | null, s: unknown) => void,
    ) => void;
  };
  client.exec = (_command, cb) => {
    const stream = new EventEmitter() as EventEmitter & {
      stderr: EventEmitter;
    };
    stream.stderr = new EventEmitter();
    cb(null, stream);
    setImmediate(() => {
      stream.emit("data", Buffer.from("hello"));
      stream.emit("close", 0);
    });
  };
  return client;
}

async function startServer() {
  db = await createFeatureDb();
  db.sqlite
    .prepare("INSERT INTO users (id, username) VALUES ('user-1', 'user-1')")
    .run();
  let router: import("express").Router | null = null;
  const host = (id: number, userId: string) => ({
    id,
    ip: `10.0.0.${id}`,
    port: 22,
    username: "root",
    userId,
    name: `Host ${id}`,
    tags: null,
    folder: null,
    authType: "password",
  });
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    sandbox: true,
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    sshClient: fakeSshClient(),
    hosts: [host(42, "user-1"), host(43, "user-1")],
    sshHosts: [
      { id: 42, ip: "10.0.0.42", port: 22, username: "root" },
      { id: 43, ip: "10.0.0.43", port: 22, username: "root" },
    ],
    permissions: ["snippets.view", "snippets.create"],
  });
  const { activate } = await import("../../../features/snippets/activate.js");
  await activate(await featureContextOf(mock));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    mock.setActor(req.header("x-test-user") ?? undefined);
    next();
  });
  app.use((req, res, next) => router!(req, res, next));
  const http = await import("node:http");
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as import("node:net").AddressInfo;
  return {
    async request(
      method: string,
      path: string,
      body?: unknown,
      user = "user-1",
    ) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          "x-test-user": user,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("POST /runs", () => {
  it("runs on every host and keeps the results", async () => {
    const server = await startServer();
    try {
      const created = await server.request("POST", "/", {
        name: "Hello",
        content: "echo hello",
      });
      const started = await server.request("POST", "/runs", {
        snippetId: created.body.id,
        hostIds: [42, 43],
      });
      expect(started.status).toBe(202);
      let run = (await server.request("GET", `/runs/${started.body.runId}`))
        .body;
      for (let i = 0; i < 50 && run.state === "running"; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        run = (await server.request("GET", `/runs/${started.body.runId}`)).body;
      }
      expect(run.state).toBe("done");
      expect(run.hosts.map((h: { state: string }) => h.state)).toEqual([
        "ok",
        "ok",
      ]);
      expect(run.hosts[0].output).toBe("hello");
      const list = await server.request("GET", "/runs");
      expect(list.body.runs).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it("refuses bad input and hosts without edit access", async () => {
    const server = await startServer();
    try {
      const created = await server.request("POST", "/", {
        name: "Hello",
        content: "echo hello",
      });
      expect(
        (await server.request("POST", "/runs", { snippetId: created.body.id }))
          .status,
      ).toBe(400);
      expect(
        (
          await server.request("POST", "/runs", {
            snippetId: created.body.id,
            hostIds: Array.from({ length: 201 }, (_, i) => i + 1),
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await server.request("POST", "/runs", {
            snippetId: created.body.id,
            hostIds: [42, 99],
          })
        ).status,
      ).toBe(403);
      expect((await server.request("GET", "/runs/nope")).status).toBe(404);
    } finally {
      await server.close();
    }
  });
});
