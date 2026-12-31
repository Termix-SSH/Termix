import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import type { Express, Request, Response } from "express";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { describe, expect, it, vi } from "vitest";
import { registerFileActionRoutes } from "../../../features/file-manager/action-routes.js";
import { registerFileContentRoutes } from "../../../features/file-manager/content-routes.js";
import { registerFileOperationRoutes } from "../../../features/file-manager/operation-routes.js";
import {
  ChannelOpenSerializer,
  SHELL_PATH_MISMATCH,
  execBuffer,
  removeStaleMarkers,
  type SSHSession,
} from "../../../features/file-manager/session.js";
import { sessionsOf } from "./fake-sessions.js";

function setup(shellHome = "/home/luke", sharedDirectory = false) {
  const sftpFiles = new Map([["/home/file", "personal file"]]);
  const shellFiles = new Map([["/home/file", "unrelated file"]]);
  const sftp = {
    realpath: (_path: string, done: (err: null, path: string) => void) =>
      done(null, "/home"),
    open: (
      path: string,
      _flags: number,
      _mode: number,
      done: (err: null, handle: Buffer) => void,
    ) => {
      if (!sftpFiles.has(path)) sftpFiles.set(path, "");
      done(null, Buffer.from(path));
    },
    close: (_handle: Buffer, done: () => void) => done(),
    rename: (from: string, to: string, done: () => void) => {
      sftpFiles.set(to, sftpFiles.get(from)!);
      sftpFiles.delete(from);
      done();
    },
    lstat: (path: string, done: (err: unknown, stats?: unknown) => void) =>
      sftpFiles.has(path) ? done(null, { mode: 0o644 }) : done({ code: 2 }),
    stat: (path: string, done: (err: null, stats: unknown) => void) =>
      done(null, { size: sftpFiles.get(path)!.length, isFile: () => true }),
    createReadStream: (path: string) =>
      Readable.from([Buffer.from(sftpFiles.get(path)!)]),
    chmod: vi.fn((_path: string, _mode: number, done: () => void) => done()),
    unlink: (path: string, done: () => void) => {
      sftpFiles.delete(path);
      done();
    },
  };
  const exec = vi.fn(
    (command: string, done: (err: null, channel: unknown) => void) => {
      const channel = Object.assign(new EventEmitter(), {
        stderr: new PassThrough(),
      });
      done(null, channel);
      setImmediate(() => {
        if (command === "pwd -P")
          channel.emit("data", Buffer.from(shellHome + "\n"));
        else if (command.startsWith("test -f ")) {
          const marker = command.match(/'([^']+)'/)?.[1] ?? "";
          if (sharedDirectory && sftpFiles.has(marker))
            channel.emit("data", Buffer.from("matched"));
        } else channel.emit("data", Buffer.from(shellFiles.get("/home/file")!));
        channel.emit("close", 0);
      });
    },
  );
  const session = {
    client: { exec },
    sftp,
    userId: "owner",
    isConnected: true,
    channelOpener: new ChannelOpenSerializer(),
  } as unknown as SSHSession;
  type Handler = (req: Request, res: Response) => unknown;
  const routes = new Map<string, Handler>();
  const app = {
    get: (path: string, fn: Handler) => routes.set("GET " + path, fn),
    post: (path: string, fn: Handler) => routes.set("POST " + path, fn),
    put: (path: string, fn: Handler) => routes.set("PUT " + path, fn),
    delete: (path: string, fn: Handler) => routes.set("DELETE " + path, fn),
  } as unknown as Express;
  const deps = {
    ctx: {
      currentActor: () => "owner",
      disposables: { add: () => {} },
      log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
    } as unknown as PluginContext,
    sshSessions: sessionsOf({ s: session }),
    keepSession: vi.fn(),
  };
  registerFileActionRoutes(app, deps);
  registerFileContentRoutes(app, deps);
  registerFileOperationRoutes(app, deps);
  const call = (route: string, input: Record<string, unknown>) =>
    new Promise<{
      status: number;
      body: Record<string, unknown>;
    }>((resolve, reject) => {
      let status = 200;
      const res = {
        status(value: number) {
          status = value;
          return res;
        },
        json(body: Record<string, unknown>) {
          resolve({ status, body });
        },
      };
      const params = { sessionId: "s", ...input };
      Promise.resolve(
        routes.get(route)!(
          { body: params, query: params } as unknown as Request,
          res as unknown as Response,
        ),
      ).catch(reject);
    });
  return { call, session, sftpFiles, shellFiles, sftp, exec };
}

describe("SFTP path namespace", () => {
  it("creates, reads, renames, changes permissions and deletes through SFTP", async () => {
    const { call, exec, sftpFiles, shellFiles, sftp } = setup();
    await expect(
      call("GET /readFile", { path: "/home/file" }),
    ).resolves.toMatchObject({
      status: 200,
      body: { content: "personal file" },
    });
    await expect(
      call("POST /createFile", { path: "/home", fileName: "new" }),
    ).resolves.toMatchObject({ status: 200 });
    expect(sftpFiles.get("/home/new")).toBe("");
    await expect(
      call("PUT /renameItem", { oldPath: "/home/file", newName: "renamed" }),
    ).resolves.toMatchObject({ status: 200 });
    expect(sftpFiles.get("/home/renamed")).toBe("personal file");
    await expect(
      call("POST /changePermissions", {
        path: "/home/renamed",
        permissions: "600",
      }),
    ).resolves.toMatchObject({ status: 200 });
    expect(sftp.chmod).toHaveBeenCalledWith(
      "/home/renamed",
      0o600,
      expect.any(Function),
    );
    await expect(
      call("PUT /moveItem", {
        oldPath: "/home/renamed",
        newPath: "/home/other/renamed",
      }),
    ).resolves.toMatchObject({ status: 200 });
    expect(sftpFiles.get("/home/other/renamed")).toBe("personal file");
    await expect(
      call("DELETE /deleteItem", {
        path: "/home/other/renamed",
        permanent: true,
      }),
    ).resolves.toMatchObject({ status: 200 });
    expect(sftpFiles.has("/home/other/renamed")).toBe(false);
    expect(shellFiles.get("/home/file")).toBe("unrelated file");
    expect(exec).not.toHaveBeenCalled();
  });

  it("refuses shell file commands when the login directories differ", async () => {
    const { session, exec } = setup();
    await expect(execBuffer(session, "cat /home/file")).resolves.toMatchObject({
      code: 1,
      stderr: SHELL_PATH_MISMATCH,
    });
    await expect(execBuffer(session, "cat /home/file")).resolves.toMatchObject({
      code: 1,
    });
    expect(exec.mock.calls.map(([command]) => command)).toEqual(["pwd -P"]);
  });

  it("refuses shell commands when both directory names match but their contents differ", async () => {
    const { session, sftpFiles, exec } = setup("/home");
    await expect(execBuffer(session, "cat /home/file")).resolves.toMatchObject({
      code: 1,
      stderr: SHELL_PATH_MISMATCH,
    });
    expect(exec.mock.calls.map(([command]) => command)).toEqual([
      "pwd -P",
      expect.stringContaining("test -f "),
    ]);
    expect([...sftpFiles.keys()]).toEqual(["/home/file"]);
  });

  it("lets a matching shell use file commands", async () => {
    const { session, exec, sftpFiles } = setup("/home", true);
    await expect(execBuffer(session, "cat /home/file")).resolves.toMatchObject({
      code: 0,
    });
    expect(exec.mock.calls.map(([command]) => command)).toEqual([
      "pwd -P",
      expect.stringContaining("test -f "),
      "cat /home/file",
    ]);
    expect([...sftpFiles.keys()]).toEqual(["/home/file"]);
  });

  it("clears check markers left by a dropped link, but not fresh ones", async () => {
    const id = "0f1e2d3c-4b5a-6978-8091-a2b3c4d5e6f7";
    const now = 1_000_000;
    const unlink = vi.fn((_path: string, done: () => void) => done());
    const sftp = {
      readdir: (dir: string, done: (err: null, list: unknown[]) => void) => {
        expect(dir).toBe("/home/luke");
        done(null, [
          {
            filename: `.termix-path-check-${id}`,
            attrs: { mtime: now - 3600 },
          },
          {
            filename: `.termix-path-check-${id.replace("0", "1")}`,
            attrs: { mtime: now - 5 },
          },
          { filename: ".termix-path-check-notes", attrs: { mtime: 0 } },
          { filename: "file", attrs: { mtime: 0 } },
        ]);
      },
      unlink,
    };
    await removeStaleMarkers(
      sftp as unknown as Parameters<typeof removeStaleMarkers>[0],
      "/home/luke/",
      now,
    );
    expect(unlink.mock.calls.map((call) => call[0])).toEqual([
      `/home/luke/.termix-path-check-${id}`,
    ]);
  });

  it("ignores a home folder it cannot list", async () => {
    const sftp = {
      readdir: (_dir: string, done: (err: Error) => void) =>
        done(new Error("denied")),
    };
    await expect(
      removeStaleMarkers(
        sftp as unknown as Parameters<typeof removeStaleMarkers>[0],
        "/home/luke",
      ),
    ).resolves.toBeUndefined();
  });
});
