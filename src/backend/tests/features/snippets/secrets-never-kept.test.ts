import { EventEmitter } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, describe, expect, it } from "vitest";
import { createMockCtx, type TestDb } from "../../../plugins/sdk/testing.js";
import { holdsSecret } from "../../../features/snippets/secret-guard.js";
import { featureContextOf } from "../../fixtures/feature-context.js";
import { createFeatureDb, manifest } from "./helpers.js";

const VALUE = "s3cr3t-made-up-value";

let db: TestDb | null = null;
let server: http.Server | null = null;

afterEach(() => {
  server?.close();
  db?.close();
});

/** A host that says back the command it got, on both streams. */
function echoingHost(commands: string[]) {
  const client = new EventEmitter() as EventEmitter & {
    exec: (command: string, done: (e: null, s: unknown) => void) => void;
  };
  client.exec = (command, done) => {
    commands.push(command);
    const stream = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      close: () => {},
    });
    done(null, stream);
    setImmediate(() => {
      stream.emit("data", Buffer.from(command));
      stream.stderr.emit("data", Buffer.from(command));
      stream.emit("close", 1);
    });
  };
  return client;
}

describe("a saved secret", () => {
  it("is not in results, run history, logs, the audit log or command history", async () => {
    db = await createFeatureDb();
    db.sqlite
      .prepare("INSERT INTO users (id, username) VALUES ('user-1', 'user-1')")
      .run();
    const commands: string[] = [];
    let router!: express.Router;
    const host = { id: 42, ip: "10.0.0.5", port: 22, username: "root" };
    const mock = createMockCtx({
      pluginId: manifest.id,
      manifest,
      sandbox: true,
      capabilities: manifest.capabilities,
      db: db.database,
      router: () => (router = express.Router()),
      sshClient: echoingHost(commands),
      hosts: [{ ...host, userId: "user-1", name: "web" } as never],
      sshHosts: [host],
      permissions: ["snippets.view", "snippets.create"],
    });
    const logged: unknown[] = [];
    const keep = (...args: unknown[]) => void logged.push(args);
    Object.assign(mock.ctx.log, {
      info: keep,
      warn: keep,
      error: keep,
      debug: keep,
    });
    const { activate } = await import("../../../features/snippets/activate.js");
    await activate(await featureContextOf(mock));

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      mock.setActor("user-1");
      router(req, res, next);
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    const call = async (path: string, body?: unknown) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method: body ? "POST" : "GET",
        headers: { "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      return response.json() as Promise<any>;
    };

    await call("/secrets", { name: "TOKEN", value: VALUE });
    const snippet = await call("/", {
      name: "Deploy",
      content: "deploy --key {{TOKEN}}",
    });
    const result = await call("/execute", {
      snippetId: snippet.id,
      hostId: 42,
    });
    const { runId } = await call("/runs", {
      snippetId: snippet.id,
      hostIds: [42],
    });
    let run = await call(`/runs/${runId}`);
    while (run.state === "running") run = await call(`/runs/${runId}`);

    // The host did get the real value.
    expect(commands).toEqual(Array(2).fill(`deploy --key ${VALUE}`));
    expect(result.output).toBe("deploy --key ••••");
    for (const kept of [
      result,
      run,
      await call("/runs"),
      await call("/secrets"),
      await call("/export"),
      mock.audits,
      logged,
    ]) {
      expect(JSON.stringify(kept)).not.toContain(VALUE);
    }
    // What command history asks before it saves a line.
    expect(await holdsSecret("user-1", `deploy --key ${VALUE}`)).toBe(true);
    expect(await holdsSecret("user-1", "deploy --key")).toBe(false);
    expect(await holdsSecret("user-2", `deploy --key ${VALUE}`)).toBe(false);
  });
});
