import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { registerHexRoutes } from "../../../features/file-manager/hex-routes.js";
import { HostTasks } from "../../../features/file-manager/tasks.js";
import { hostByteSource } from "../../../features/file-manager/hex-source.js";
import type { SSHSession } from "../../../features/file-manager/session.js";
import { manifest } from "./helpers.js";
import { sessionsOf } from "./fake-sessions.js";

// The commands for hosts without SFTP run in a real shell here.
vi.mock(
  "../../../features/file-manager/session.js",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    execBuffer: (_session: unknown, command: string) =>
      new Promise((resolve) => {
        execFile(
          "sh",
          ["-c", command],
          { encoding: "buffer" },
          (error, stdout, stderr) =>
            resolve({
              code: error ? (error.code as number) : 0,
              stdout,
              stderr: String(stderr),
            }),
        );
      }),
  }),
);

const shell = { scpLegacy: true } as SSHSession;
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "hex-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(process.platform === "win32")("shell byte source", () => {
  it("reads parts of a file whose name needs quoting", async () => {
    const path = join(dir, "it's $(a) file");
    writeFileSync(path, Buffer.from([0, 1, 2, 3, 250, 255]));
    const source = await hostByteSource(shell, path);
    expect(source.size).toBe(6);
    expect([...(await source.read(3, 10))]).toEqual([3, 250, 255]);
    expect([...(await source.read(0, 2))]).toEqual([0, 1]);
  });

  it("says a missing file or a folder is not found", async () => {
    await expect(hostByteSource(shell, join(dir, "no"))).rejects.toMatchObject({
      status: 404,
    });
    await expect(hostByteSource(shell, dir)).rejects.toMatchObject({
      status: 404,
    });
  });

  it.skipIf(process.getuid?.() === 0)(
    "says when it may not read a file",
    async () => {
      const path = join(dir, "locked");
      writeFileSync(path, "x");
      chmodSync(path, 0);
      await expect(hostByteSource(shell, path)).rejects.toMatchObject({
        status: 403,
      });
    },
  );
});

describe.skipIf(process.platform === "win32")("hex routes", () => {
  it("reads a part and finds bytes on the caller's session", async () => {
    const path = join(dir, "routed");
    writeFileSync(path, "hello hex world");
    const app = express();
    app.use(express.json());
    const mock = createMockCtx({ pluginId: manifest.id, manifest });
    mock.setActor("user-1");
    app.use((_req, _res, next) => {
      mock.setActor("user-1");
      next();
    });
    const tasks = new HostTasks();
    const sessions = {
      s1: { isConnected: true, scpLegacy: true } as SSHSession,
    };
    registerHexRoutes(app, {
      ctx: mock.ctx,
      sshSessions: sessionsOf(sessions),
      tasks,
    });
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const query = (extra: string) =>
      fetch(`${base}/readRange?sessionId=s1&${extra}`);
    try {
      const part = await (
        await query(`path=${encodeURIComponent(path)}&offset=6&length=3`)
      ).json();
      expect(part).toEqual({
        size: 15,
        offset: 6,
        data: Buffer.from("hex").toString("base64"),
      });
      expect((await query("path=/no-such&offset=0&length=1")).status).toBe(404);
      expect((await query("offset=0&length=1")).status).toBe(400);
      expect((await query("path=/x&offset=-1&length=1")).status).toBe(400);
      const post = (body: unknown) =>
        fetch(`${base}/findBytes`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      expect((await post({ sessionId: "s1", path, from: 0 })).status).toBe(400);
      const needle = Buffer.from("world").toString("base64");
      expect(
        (await post({ sessionId: "gone", path, from: 0, bytes: needle }))
          .status,
      ).toBe(400);
      const started = await post({
        sessionId: "s1",
        path,
        from: 0,
        bytes: needle,
      });
      const { taskId } = (await started.json()) as { taskId: string };
      const page = await tasks.poll("user-1", taskId, 0, 2000);
      expect(page?.events).toEqual([{ kind: "match", offset: 10 }]);
    } finally {
      server.close();
      tasks.stopAll();
    }
  });
});
