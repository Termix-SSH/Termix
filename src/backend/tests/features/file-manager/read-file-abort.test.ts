import { EventEmitter } from "node:events";
import type { Express, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { registerFileContentRoutes } from "../../../features/file-manager/content-routes.js";

const read = vi.hoisted(() => ({ chunks: 0 }));

vi.mock("../../../features/file-manager/open-session.js", () => ({
  openSession: () => ({}),
}));
vi.mock("../../../features/file-manager/sftp-promisify.js", () => ({
  promisifySftpStat: async () => ({ isFile: () => true, size: 3 }),
}));
vi.mock("../../../features/file-manager/session.js", () => ({
  getSessionSftp: async () => ({
    createReadStream: () =>
      (async function* () {
        for (let i = 0; i < 3; i++) {
          read.chunks++;
          yield Buffer.from("a");
        }
      })(),
  }),
}));
vi.mock("../../../features/file-manager/write-routes.js", () => ({
  registerFileWriteRoutes: vi.fn(),
}));
vi.mock("../../../features/file-manager/upload-routes.js", () => ({
  registerFileUploadRoutes: vi.fn(),
}));

type Handler = (req: Request, res: Response) => Promise<unknown>;

async function readFile(closed: boolean) {
  const routes = new Map<string, Handler>();
  const app = {
    get: (path: string, handler: Handler) => routes.set(path, handler),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  } as unknown as Express;
  registerFileContentRoutes(app, {
    ctx: { log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } },
  } as unknown as Parameters<typeof registerFileContentRoutes>[1]);
  const res = Object.assign(new EventEmitter(), {
    closed,
    json: vi.fn(),
    status: vi.fn().mockReturnThis(),
  });
  read.chunks = 0;
  await routes.get("/readFile")!(
    { query: { sessionId: "1", path: "/a.png" } } as unknown as Request,
    res as unknown as Response,
  );
  return res;
}

describe("reading a file for a caller who left", () => {
  it("stops after the current chunk and answers nothing", async () => {
    const res = await readFile(true);
    expect(read.chunks).toBe(1);
    expect(res.json).not.toHaveBeenCalled();
  });

  it("reads it all for a caller who waits", async () => {
    const res = await readFile(false);
    expect(read.chunks).toBe(3);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ content: "aaa" }),
    );
  });
});
