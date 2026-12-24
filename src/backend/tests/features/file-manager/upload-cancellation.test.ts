import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import type { Express, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { registerFileContentRoutes } from "../../../features/file-manager/content-routes";
import type { SSHSession } from "../../../features/file-manager/session";

const { getSessionSftp, execChannel } = vi.hoisted(() => ({
  getSessionSftp: vi.fn(),
  execChannel: vi.fn(),
}));
vi.mock("../../../features/file-manager/session.js", () => ({
  getSessionSftp,
  getLiveSessionSftp: (session: unknown) => getSessionSftp(session),
  execChannel,
  SessionLostError: class extends Error {},
}));

function setup(route = "/uploadFileChunk") {
  const routes = new Map<string, (req: Request, res: Response) => void>();
  const app = {
    get: vi.fn(),
    post: (path: string, handler: (req: Request, res: Response) => void) =>
      routes.set(path, handler),
  } as unknown as Express;
  registerFileContentRoutes(app, {
    ctx: {
      currentActor: () => "user-1",
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    } as unknown as PluginContext,
    sshSessions: { s: { isConnected: true } as SSHSession },
    verifySessionOwnership: () => true,
  });
  const req = Object.assign(new PassThrough(), {
    query: {
      sessionId: "s",
      path: "/",
      fileName: "upload.bin",
      offset: "0",
      totalSize: "4",
    },
    headers: {
      "content-type": "multipart/form-data; boundary=test-boundary",
      "transfer-encoding": "chunked",
    },
    body: Buffer.from("data"),
    complete: true,
  });
  const res = Object.assign(new EventEmitter(), {
    writableFinished: false,
    json: vi.fn(),
    status: vi.fn().mockReturnThis(),
  });
  const start = () =>
    routes.get(route)!(req as unknown as Request, res as unknown as Response);
  return { req, res, start };
}

function sftp() {
  // Keep the SSH write pending after HTTP has received the complete body.
  const stream = new Writable({ write() {} });
  return {
    stream,
    createWriteStream: vi.fn(() => stream),
    unlink: vi.fn((_path: string, done: () => void) => done()),
  };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe("chunk upload disconnects", () => {
  it.each(["false", "true"])(
    "opens the first chunk with overwrite=%s and never deletes a rejected destination",
    async (overwrite) => {
      const remote = sftp();
      getSessionSftp.mockResolvedValue(remote);
      const { req, res, start } = setup();
      Object.assign(req.query, { overwrite });
      start();
      await settled();
      expect(remote.createWriteStream).toHaveBeenCalledWith("/upload.bin", {
        flags: overwrite === "false" ? "wx" : "w",
        start: 0,
      });
      remote.stream.emit("error", new Error("File exists"));
      res.emit("close");
      expect(remote.unlink).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
    },
  );

  it("stops SSH writes when the client disconnects after sending its body", async () => {
    const remote = sftp();
    getSessionSftp.mockResolvedValue(remote);
    const { res, start } = setup();
    start();
    await settled();
    expect(remote.createWriteStream).toHaveBeenCalledOnce();
    remote.stream.emit("open", Buffer.from("handle"));
    res.emit("close");
    expect(remote.stream.destroyed).toBe(true);
    expect(remote.unlink).toHaveBeenCalledWith(
      "/upload.bin",
      expect.any(Function),
    );
    remote.stream.emit("finish");
    expect(res.json).not.toHaveBeenCalled();
  });

  it("does not open a remote file if cancelled while waiting for SFTP", async () => {
    const remote = sftp();
    let connect!: (value: typeof remote) => void;
    getSessionSftp.mockReturnValue(
      new Promise((resolve) => {
        connect = resolve;
      }),
    );
    const { res, start } = setup();
    start();
    res.emit("close");
    connect(remote);
    await settled();
    expect(remote.createWriteStream).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
    remote.stream.destroy();
  });

  it("does not cancel a successfully completed response", async () => {
    const remote = sftp();
    getSessionSftp.mockResolvedValue(remote);
    const { res, start } = setup();
    start();
    await settled();
    remote.stream.emit("finish");
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ complete: true }),
    );
    res.writableFinished = true;
    res.emit("close");
    expect(remote.stream.destroyed).toBe(false);
    remote.stream.destroy();
  });
});

describe("multipart upload disconnects", () => {
  it("rejects a protected destination without deleting it when dismissed", async () => {
    const remote = {
      open: vi.fn((_p, _flags, callback) => callback(new Error("File exists"))),
      unlink: vi.fn(),
    };
    getSessionSftp.mockResolvedValue(remote);
    const { req, res, start } = setup("/uploadFileStream");
    start();
    req.end(
      [
        "--test-boundary",
        'Content-Disposition: form-data; name="sessionId"',
        "",
        "s",
        "--test-boundary",
        'Content-Disposition: form-data; name="path"',
        "",
        "/",
        "--test-boundary",
        'Content-Disposition: form-data; name="overwrite"',
        "",
        "false",
        "--test-boundary",
        'Content-Disposition: form-data; name="file"; filename="a.txt"',
        "Content-Type: text/plain",
        "",
        "data",
        "--test-boundary--",
        "",
      ].join("\r\n"),
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(remote.open).toHaveBeenCalledWith(
      "/a.txt",
      "wx",
      expect.any(Function),
    );
    expect(res.status).toHaveBeenCalledWith(500);
    res.emit("close");
    expect(remote.unlink).not.toHaveBeenCalled();
  });

  it("keeps normal request completion alive but cancels unfinished SSH writes on response disconnect", async () => {
    const remote = {
      ...sftp(),
      unlink: vi.fn((_path, callback) => callback(null)),
      // Multipart uploads use pipelined SFTP writes (open/write/close).
      open: vi.fn((_p: string, _f: string, cb: (e: null, h: Buffer) => void) =>
        cb(null, Buffer.from("h")),
      ),
      write: vi.fn(),
      close: vi.fn((_h: Buffer, cb: () => void) => cb()),
    };
    getSessionSftp.mockResolvedValue(remote);
    const { req, res, start } = setup("/uploadFileStream");
    start();
    req.end(
      [
        "--test-boundary",
        'Content-Disposition: form-data; name="sessionId"',
        "",
        "s",
        "--test-boundary",
        'Content-Disposition: form-data; name="path"',
        "",
        "/",
        "--test-boundary",
        'Content-Disposition: form-data; name="file"; filename="a.txt"',
        "Content-Type: text/plain",
        "",
        "data",
        "--test-boundary--",
        "",
      ].join("\r\n"),
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(remote.open).toHaveBeenCalledWith(
      "/a.txt",
      "w",
      expect.any(Function),
    );
    req.emit("close");
    expect(remote.close).not.toHaveBeenCalled();
    res.emit("close");
    expect(remote.close).toHaveBeenCalled();
    expect(remote.unlink).toHaveBeenCalledWith("/a.txt", expect.any(Function));
    expect(res.json).not.toHaveBeenCalled();
  });

  it("keeps a UTF-8 file name as sent", async () => {
    const remote = {
      ...sftp(),
      unlink: vi.fn((_path, callback) => callback(null)),
      open: vi.fn((_p: string, _f: string, cb: (e: null, h: Buffer) => void) =>
        cb(null, Buffer.from("h")),
      ),
      write: vi.fn(),
      close: vi.fn((_h: Buffer, cb: () => void) => cb()),
    };
    getSessionSftp.mockResolvedValue(remote);
    const { req, start } = setup("/uploadFileStream");
    start();
    req.end(
      Buffer.from(
        [
          "--test-boundary",
          'Content-Disposition: form-data; name="sessionId"',
          "",
          "s",
          "--test-boundary",
          'Content-Disposition: form-data; name="path"',
          "",
          "/",
          "--test-boundary",
          'Content-Disposition: form-data; name="file"; filename="中文 文件.txt"',
          "Content-Type: text/plain",
          "",
          "data",
          "--test-boundary--",
          "",
        ].join("\r\n"),
        "utf8",
      ),
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(remote.open).toHaveBeenCalledWith(
      "/中文 文件.txt",
      "w",
      expect.any(Function),
    );
    req.emit("close");
  });

  it.each([
    "Unable to start subsystem: sftp",
    "Received exit code 127 while establishing SFTP session",
  ])("uploads with cat when SFTP fails with %s", async (message) => {
    getSessionSftp.mockRejectedValue(new Error(message));
    const received: Buffer[] = [];
    const channel = Object.assign(
      new Writable({
        autoDestroy: false,
        write(chunk, _enc, done) {
          received.push(chunk);
          done();
        },
        final(done) {
          done();
          setImmediate(() => channel.emit("close", 0));
        },
      }),
      { stderr: new EventEmitter() },
    );
    execChannel.mockImplementation((_s, _cmd, cb) => cb(undefined, channel));
    const { req, res, start } = setup("/uploadFileStream");
    start();
    req.end(
      [
        "--test-boundary",
        'Content-Disposition: form-data; name="sessionId"',
        "",
        "s",
        "--test-boundary",
        'Content-Disposition: form-data; name="path"',
        "",
        "/tmp",
        "--test-boundary",
        'Content-Disposition: form-data; name="file"; filename="a.txt"',
        "Content-Type: text/plain",
        "",
        "data",
        "--test-boundary--",
        "",
      ].join("\r\n"),
    );
    await vi.waitFor(() =>
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ path: "/tmp/a.txt" }),
      ),
    );
    expect(execChannel.mock.calls[0]?.[1]).toBe("cat > '/tmp/a.txt'");
    expect(Buffer.concat(received).toString()).toBe("data");
  });
});

describe("upload root link guard", () => {
  it("refuses a chunk upload that would write through a nested link", async () => {
    const remote = {
      ...sftp(),
      lstat: vi.fn((path: string, done: (e: unknown, s?: unknown) => void) =>
        path === "/root/link"
          ? done(null, { isSymbolicLink: () => true, isDirectory: () => false })
          : done({ code: 2 }),
      ),
    };
    getSessionSftp.mockResolvedValue(remote);
    const { req, res, start } = setup();
    Object.assign(req.query, {
      path: "/root/link",
      uploadRoot: "/root",
      overwrite: "true",
    });
    start();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(res.status).toHaveBeenCalledWith(400);
    expect(remote.createWriteStream).not.toHaveBeenCalled();
  });

  it("refuses a stream upload through a nested link before opening anything", async () => {
    const remote = {
      open: vi.fn(),
      unlink: vi.fn(),
      lstat: vi.fn((path: string, done: (e: unknown, s?: unknown) => void) =>
        done(null, { isSymbolicLink: () => true, isDirectory: () => true }),
      ),
    };
    getSessionSftp.mockResolvedValue(remote);
    const { req, res, start } = setup("/uploadFileStream");
    start();
    req.end(
      [
        ["sessionId", "s"],
        ["path", "/root/d"],
        ["uploadRoot", "/root"],
        ["overwrite", "true"],
      ]
        .flatMap(([name, value]) => [
          "--test-boundary",
          `Content-Disposition: form-data; name="${name}"`,
          "",
          value,
        ])
        .concat([
          "--test-boundary",
          'Content-Disposition: form-data; name="file"; filename="a.txt"',
          "Content-Type: text/plain",
          "",
          "data",
          "--test-boundary--",
          "",
        ])
        .join("\r\n"),
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(res.status).toHaveBeenCalledWith(400);
    expect(remote.open).not.toHaveBeenCalled();
  });
});
