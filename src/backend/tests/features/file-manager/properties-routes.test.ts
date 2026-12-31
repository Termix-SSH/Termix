import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Express, Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { registerPropertiesRoutes } from "../../../features/file-manager/properties-routes.js";
import type { SSHSession } from "../../../features/file-manager/session.js";
import { sessionsOf } from "./fake-sessions.js";

const { execBuffer } = vi.hoisted(() => ({ execBuffer: vi.fn() }));
vi.mock("../../../features/file-manager/session.js", () => ({
  execBuffer,
  getLiveSessionSftp: vi.fn(),
}));

function setup(connected = true) {
  const routes = new Map<string, (req: Request, res: Response) => void>();
  registerPropertiesRoutes(
    { post: (p: string, h: never) => routes.set(p, h) } as unknown as Express,
    {
      ctx: {
        currentActor: () => "u",
        log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
      } as unknown as PluginContext,
      sshSessions: sessionsOf({ s: { isConnected: connected } as SSHSession }),
    },
  );
  return (body: Record<string, unknown>) =>
    new Promise<{ status: number; body: Record<string, unknown> }>(
      (resolve) => {
        let status = 200;
        const res = {
          headersSent: false,
          status(c: number) {
            status = c;
            return res;
          },
          json(b: Record<string, unknown>) {
            resolve({ status, body: b });
          },
        };
        routes.get("/dirSizes")!(
          { body } as Request,
          res as unknown as Response,
        );
      },
    );
}

const out = (s: string) => ({ stdout: Buffer.from(s) });

describe("dirSizes", () => {
  it("rejects a session that is not connected", async () => {
    expect((await setup(false)({ sessionId: "s", paths: ["/a"] })).status).toBe(
      400,
    );
  });

  it("parses du -sb output", async () => {
    execBuffer.mockResolvedValueOnce(out("42\t/a\n7\t/b c\n"));
    const r = await setup()({ sessionId: "s", paths: ["/a", "/b c"] });
    expect(r.body.sizes).toEqual({ "/a": 42, "/b c": 7 });
  });

  it("falls back to du -sk for paths -sb missed", async () => {
    execBuffer
      .mockResolvedValueOnce(out("42\t/a\n"))
      .mockResolvedValueOnce(out("3\t/b\n"));
    const r = await setup()({ sessionId: "s", paths: ["/a", "/b"] });
    expect(r.body.sizes).toEqual({ "/a": 42, "/b": 3072 });
  });

  it.skipIf(process.platform !== "linux")(
    "leaves other mounted disks alone when a listing asks",
    async () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "termix-du-"));
      const folder = path.join(root, "it's a folder");
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, "file"), Buffer.alloc(5000));
      execBuffer.mockImplementation(async (_session, command: string) =>
        out(execFileSync("sh", ["-c", `${command} || true`]).toString()),
      );
      try {
        const paths = [folder, "/proc"];
        const listed = await setup()({ sessionId: "s", paths, listing: true });
        expect(Object.keys(listed.body.sizes as object)).toEqual([folder]);
        const asked = await setup()({ sessionId: "s", paths: [folder] });
        expect(asked.body.sizes).toEqual(listed.body.sizes);
      } finally {
        execBuffer.mockReset();
        fs.rmSync(root, { recursive: true });
      }
    },
  );
});
