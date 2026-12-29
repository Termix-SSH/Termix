import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { Express, Request, Response } from "express";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  folderArchiveCommand,
  folderArchiveName,
  folderProbeCommand,
  registerFolderDownloadRoutes,
} from "../../../features/file-manager/folder-download.js";
import {
  execChannel,
  type SSHSession,
} from "../../../features/file-manager/session.js";
import { sessionsOf } from "./fake-sessions.js";

vi.mock("../../../features/file-manager/session.js", () => ({
  execChannel: vi.fn(),
}));

type Channel = EventEmitter & {
  stderr: EventEmitter;
  write: ReturnType<typeof vi.fn>;
  pause: () => void;
  resume: () => void;
  destroy: () => void;
};

function channel(): Channel {
  return Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    write: vi.fn(),
    pause: () => {},
    resume: () => {},
    destroy: () => {},
  });
}

/** Answers the probe with `word`, and the archive command with `bytes`. */
function host(word: string, bytes = "PK") {
  const commands: string[] = [];
  vi.mocked(execChannel).mockImplementation((_s, command, cb) => {
    commands.push(command);
    const stream = channel();
    cb(undefined, stream as never);
    setTimeout(() => {
      stream.emit(
        "data",
        Buffer.from(command.startsWith("if [") ? `${word}\n` : bytes),
      );
      stream.emit("close", 0);
    }, 0);
  });
  return commands;
}

function setup(owned = true) {
  const routes = new Map<string, (req: Request, res: Response) => unknown>();
  registerFolderDownloadRoutes(
    {
      post: (path: string, h: never) => routes.set(`POST ${path}`, h),
      get: (path: string, h: never) => routes.set(`GET ${path}`, h),
    } as unknown as Express,
    {
      ctx: {
        currentActor: () => "user",
        log: { warn: vi.fn(), info: vi.fn() },
      } as unknown as PluginContext,
      sshSessions: sessionsOf(
        { s: { isConnected: true } as SSHSession },
        () => owned,
      ),
    },
  );
  return routes;
}

function response() {
  const headers = new Map<string, string>();
  const res = Object.assign(new PassThrough(), {
    headersSent: false,
    setHeader: (name: string, value: string) => headers.set(name, value),
    removeHeader: (name: string) => headers.delete(name),
    status: vi.fn(function (this: { code?: number }, code: number) {
      this.code = code;
      return this;
    }),
    json: vi.fn(),
    locals: {},
  });
  return { res, headers };
}

beforeEach(() => vi.resetAllMocks());

describe("folder download commands", () => {
  it("names the archive after the folder", () => {
    expect(folderArchiveName("/var/www/", "zip")).toBe("www.zip");
    expect(folderArchiveName("/srv/data", "tar.gz")).toBe("data.tar.gz");
  });

  it("writes the archive to stdout and quotes names", () => {
    expect(folderArchiveCommand("/srv/it's", "zip")).toBe(
      `cd '/srv' && zip -qry - -- './it'\\''s'`,
    );
    expect(folderArchiveCommand("/srv/data", "tar.gz")).toBe(
      `tar -czf - -C '/srv' -- 'data'`,
    );
    expect(folderArchiveCommand("/top", "tar.gz")).toBe(
      `tar -czf - -C '/' -- 'top'`,
    );
  });

  it("checks the folder before looking for zip, then tar", () => {
    const probe = folderProbeCommand("/srv/data");
    expect(probe.indexOf("echo denied")).toBeLessThan(probe.indexOf("zip"));
    expect(probe.indexOf("echo zip")).toBeLessThan(probe.indexOf("tar.gz"));
  });
});

describe("folder download routes", () => {
  it.each([
    ["zip", 200, { format: "zip", fileName: "data.zip" }],
    ["tar.gz", 200, { format: "tar.gz", fileName: "data.tar.gz" }],
    ["none", 400, expect.objectContaining({ code: "noArchiver" })],
    ["denied", 403, expect.objectContaining({ error: "Permission denied" })],
    ["missing", 404, expect.objectContaining({ fileNotFound: true })],
  ])("check answers %s", async (word, status, body) => {
    host(word);
    const { res } = response();
    await setup().get("POST /downloadFolderCheck")!(
      { body: { sessionId: "s", path: "/srv/data" } } as Request,
      res as unknown as Response,
    );
    if (status !== 200) expect(res.status).toHaveBeenCalledWith(status);
    else expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(body);
  });

  it("refuses someone else's session", async () => {
    const { res } = response();
    await setup(false).get("POST /downloadFolderCheck")!(
      { body: { sessionId: "s", path: "/srv" } } as Request,
      res as unknown as Response,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(execChannel).not.toHaveBeenCalled();
  });

  it("refuses a format it does not know", async () => {
    const { res } = response();
    setup().get("GET /downloadFolderStream")!(
      {
        method: "GET",
        query: { sessionId: "s", path: "/srv", format: "rar; rm -rf /" },
      } as unknown as Request,
      res as unknown as Response,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(execChannel).not.toHaveBeenCalled();
  });

  it("streams the archive with its name", async () => {
    const commands = host("zip", "PK-bytes");
    const { res, headers } = response();
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    setup().get("GET /downloadFolderStream")!(
      {
        method: "GET",
        query: { sessionId: "s", path: "/srv/data", format: "zip" },
      } as unknown as Request,
      res as unknown as Response,
    );
    await new Promise((resolve) => res.on("finish", resolve));
    expect(commands).toEqual([`cd '/srv' && zip -qry - -- './data'`]);
    expect(headers.get("Content-Type")).toBe("application/zip");
    expect(headers.get("Content-Disposition")).toContain("data.zip");
    expect(Buffer.concat(chunks).toString()).toBe("PK-bytes");
  });
});
