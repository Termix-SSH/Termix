import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  dialHost,
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { startServer, type TestServer } from "./helpers.js";

// Copies run as jobs; core's host check and job history need no database here.
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ canAccessHost: async () => ({ hasAccess: true }) }),
  },
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentOperationRepository: () => ({
    insertRun: async () => {},
    updateRunFrom: async () => true,
  }),
}));

let source: LocalSshServer;
let dest: LocalSshServer;
let server: TestServer;
let root: string;

const sshHost = (id: number, port: number) => ({
  id,
  ip: "127.0.0.1",
  port,
  username: "tester",
  userId: "user-1",
  authType: "password",
  password: "secret",
});

async function connect(sessionId: string, hostId: number, port: number) {
  const res = await server.request("POST", "/connect", {
    body: { sessionId, hostId, ip: "127.0.0.1", port, username: "tester" },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function waitForTransfer(transferId: string) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const res = await server.request("GET", `/transferStatus/${transferId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    if (res.body.status !== "running") return res.body;
    if (Date.now() > deadline) throw new Error("transfer never finished");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function transfer(body: Record<string, unknown>) {
  const res = await server.request("POST", "/transferToHost", {
    body: { sourceSessionId: "src", destSessionId: "dst", ...body },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return waitForTransfer(res.body.transferId);
}

function folder(name: string) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "fm-xfer-"));
  source = await startLocalSshServer(root, { privateTmp: folder("src-tmp") });
  dest = await startLocalSshServer(root, { privateTmp: folder("dst-tmp") });
  server = await startServer({
    sshHosts: [sshHost(1, source.port), sshHost(2, dest.port)],
    sshConnect: dialHost,
  });
  await connect("src", 1, source.port);
  await connect("dst", 2, dest.port);
}, 30_000);

afterAll(async () => {
  for (const sessionId of ["src", "dst"]) {
    await server.request("POST", "/disconnect", { body: { sessionId } });
  }
  await server.close();
  await source.close();
  await dest.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("transfers between two hosts", { timeout: 60_000 }, () => {
  it("previews the method it would use", async () => {
    const from = folder("preview-from");
    fs.writeFileSync(path.join(from, "a.txt"), "a");
    const res = await server.request("POST", "/transferMethodPreview", {
      body: {
        sourceSessionId: "src",
        destSessionId: "dst",
        sourcePaths: [from],
        destPath: folder("preview-to"),
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toBeTypeOf("object");
  });

  it("copies one file", async () => {
    const from = folder("one-from");
    const to = folder("one-to");
    const data = crypto.randomBytes(300_000);
    fs.writeFileSync(path.join(from, "blob.bin"), data);

    const done = await transfer({
      sourcePaths: [path.join(from, "blob.bin")],
      destPath: path.join(to, "blob.bin"),
    });
    expect(done.status, JSON.stringify(done)).toBe("success");
    expect(fs.readFileSync(path.join(to, "blob.bin")).equals(data)).toBe(true);
  });

  it("copies a large file in parallel segments", async () => {
    const from = folder("big-from");
    const to = folder("big-to");
    const data = crypto.randomBytes(24 * 1024 * 1024);
    fs.writeFileSync(path.join(from, "big.bin"), data);

    const done = await transfer({
      sourcePaths: [path.join(from, "big.bin")],
      destPath: path.join(to, "big.bin"),
      parallelSegmentCount: 4,
    });
    expect(done.status, JSON.stringify(done)).toBe("success");
    expect(fs.readFileSync(path.join(to, "big.bin")).equals(data)).toBe(true);
  }, 60_000);

  it("copies a folder with tar", async () => {
    const from = folder("tar-from");
    fs.mkdirSync(path.join(from, "inner"));
    fs.writeFileSync(path.join(from, "inner", "x.txt"), "x");
    fs.writeFileSync(path.join(from, "y.txt"), "y");
    const to = folder("tar-to");

    const done = await transfer({
      sourcePaths: [from],
      destPath: to,
      methodPreference: "tar",
    });
    expect(done.status, JSON.stringify(done)).toBe("success");
    expect(
      fs.readFileSync(path.join(to, "tar-from", "inner", "x.txt"), "utf8"),
    ).toBe("x");
  });

  it("copies a folder item by item over SFTP", async () => {
    const from = folder("item-from");
    fs.mkdirSync(path.join(from, "deep", "er"), { recursive: true });
    fs.writeFileSync(path.join(from, "deep", "er", "z.txt"), "z");
    fs.writeFileSync(path.join(from, "top.txt"), "top");
    const to = folder("item-to");

    const done = await transfer({
      sourcePaths: [from],
      destPath: to,
      methodPreference: "item_sftp",
    });
    expect(done.status, JSON.stringify(done)).toBe("success");
    expect(
      fs.readFileSync(
        path.join(to, "item-from", "deep", "er", "z.txt"),
        "utf8",
      ),
    ).toBe("z");
  });

  it("copies empty files", async () => {
    const from = folder("empty-from");
    fs.writeFileSync(path.join(from, "a"), "");
    fs.writeFileSync(path.join(from, "b"), "b");
    const to = folder("empty-to");
    const one = await transfer({
      sourcePaths: [path.join(from, "a")],
      destPath: path.join(to, "a"),
    });
    expect(one.status, JSON.stringify(one)).toBe("success");
    expect(fs.statSync(path.join(to, "a")).size).toBe(0);
    const all = await transfer({
      sourcePaths: [from],
      destPath: to,
      methodPreference: "item_sftp",
    });
    expect(all.status, JSON.stringify(all)).toBe("success");
    expect(fs.readdirSync(path.join(to, "empty-from")).sort()).toEqual([
      "a",
      "b",
    ]);
  });

  it.each(["item_sftp", "tar"])(
    "goes on after the link drops (%s)",
    async (methodPreference) => {
      const { speedLimits } =
        await import("../../../features/file-manager/speed-limit.js");
      const MB = 1024 * 1024;
      const from = folder(`drop-${methodPreference}`);
      const files = ["a.bin", "b.bin", "c.bin"];
      for (const name of files)
        fs.writeFileSync(path.join(from, name), crypto.randomBytes(2 * MB));
      const to = folder(`drop-${methodPreference}-to`);
      speedLimits.setSource(async () => 4 * MB);
      try {
        const start = await server.request("POST", "/transferToHost", {
          body: {
            sourceSessionId: "src",
            destSessionId: "dst",
            sourcePaths: [from],
            destPath: to,
            move: true,
            methodPreference,
          },
        });
        const { transferId } = start.body;
        await vi.waitFor(
          async () => {
            const now = await server.request(
              "GET",
              `/transferStatus/${transferId}`,
            );
            expect(now.body.phase).toBe("transferring");
            expect(now.body.bytesTransferred).toBeGreaterThan(MB);
          },
          { timeout: 10_000, interval: 10 },
        );
        expect(source.drop(1)).toBeGreaterThan(0);
        speedLimits.setSource(async () => 0);
        const done = await waitForTransfer(transferId);
        expect(done.status, JSON.stringify(done)).toBe("success");
        const made = path.join(to, path.basename(from));
        expect(fs.readdirSync(made).sort()).toEqual(files);
        expect(fs.existsSync(from)).toBe(false);
      } finally {
        speedLimits.setSource(async () => 0);
      }
    },
  );

  it("stays paused between the files of a folder", async () => {
    const { jobs } = await import("../../../jobs/jobs.js");
    const from = folder("pause-from");
    for (let i = 0; i < 300; i++) {
      fs.writeFileSync(path.join(from, `${i}.txt`), `file ${i}`);
    }
    const to = folder("pause-to");
    const start = await server.request("POST", "/transferToHost", {
      body: {
        sourceSessionId: "src",
        destSessionId: "dst",
        sourcePaths: [from],
        destPath: to,
        methodPreference: "item_sftp",
      },
    });
    const { transferId } = start.body;
    const state = async () =>
      (await server.request("GET", `/transferStatus/${transferId}`)).body;

    await vi.waitFor(
      async () => expect((await state()).itemsCompleted).toBeGreaterThan(3),
      { timeout: 10_000, interval: 5 },
    );
    expect(await jobs.setPaused("user-1", transferId, true)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const held = await state();
    expect(held.status).toBe("running");
    expect(held.itemsCompleted).toBeLessThan(300);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect((await state()).itemsCompleted).toBe(held.itemsCompleted);

    expect(await jobs.setPaused("user-1", transferId, false)).toBe(true);
    const done = await waitForTransfer(transferId);
    expect(done.status, JSON.stringify(done)).toBe("success");
    expect(fs.readdirSync(path.join(to, "pause-from"))).toHaveLength(300);
  });

  it("keeps to the owner's speed, and to one set while it runs", async () => {
    const { jobs } = await import("../../../jobs/jobs.js");
    const { speedLimits } =
      await import("../../../features/file-manager/speed-limit.js");
    const MB = 1024 * 1024;
    speedLimits.setSource(async () => 4 * MB);
    try {
      const from = folder("slow-from");
      const data = crypto.randomBytes(24 * MB);
      fs.writeFileSync(path.join(from, "s.bin"), data);
      const to = path.join(folder("slow-to"), "s.bin");
      const start = await server.request("POST", "/transferToHost", {
        body: {
          sourceSessionId: "src",
          destSessionId: "dst",
          sourcePaths: [path.join(from, "s.bin")],
          destPath: to,
        },
      });
      const { transferId } = start.body;
      const bytes = async () =>
        (await server.request("GET", `/transferStatus/${transferId}`)).body
          .bytesTransferred ?? 0;
      await vi.waitFor(async () => expect(await bytes()).toBeGreaterThan(0), {
        timeout: 10_000,
        interval: 20,
      });
      const speed = async (ms: number) => {
        const before = await bytes();
        const at = Date.now();
        await new Promise((resolve) => setTimeout(resolve, ms));
        return ((await bytes()) - before) / ((Date.now() - at) / 1000) / MB;
      };
      // Progress moves in 256 KB steps, so leave room for one or two.
      const shared = await speed(2_000);
      expect(shared).toBeGreaterThan(3.2);
      expect(shared).toBeLessThan(4.8);
      expect((await jobs.get("user-1", transferId))?.speedLimit).toBeNull();
      expect(await jobs.setSpeedLimit("user-1", transferId, MB)).toBe(true);
      // What was let through at the old speed drains first, slower under load.
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(await speed(2_000)).toBeLessThan(1.6);
      expect(await jobs.setSpeedLimit("user-1", transferId, 0)).toBe(true);
      const done = await waitForTransfer(transferId);
      expect(done.status, JSON.stringify(done)).toBe("success");
      expect(fs.readFileSync(to).equals(data)).toBe(true);
    } finally {
      speedLimits.setSource(async () => 0);
    }
  }, 60_000);

  it("shows a download the browser runs as a job with a speed", async () => {
    const { jobs } = await import("../../../jobs/jobs.js");
    const { speedLimits } =
      await import("../../../features/file-manager/speed-limit.js");
    const MB = 1024 * 1024;
    speedLimits.setSource(async () => MB);
    const file = crypto.randomBytes(4 * MB);
    const from = path.join(root, "browser.bin");
    fs.writeFileSync(from, file);
    const mine = async () =>
      (await jobs.list("user-1")).filter((job) => job.kind === "file-download");
    const get = (signal?: AbortSignal) =>
      fetch(
        `${server.baseUrl}/downloadFileStream?${new URLSearchParams({
          sessionId: "src",
          path: from,
        })}`,
        { headers: { "x-test-user": "user-1" }, signal },
      );
    try {
      const whole = get().then((res) => res.arrayBuffer());
      await vi.waitFor(async () => expect(await mine()).toHaveLength(1), 4000);
      const [job] = await mine();
      expect(job.speedLimit).toBeNull();
      expect(job.progress?.total).toBe(file.length);
      expect(await jobs.setSpeedLimit("user-1", job.id, 0)).toBe(true);
      expect(Buffer.from(await whole).equals(file)).toBe(true);
      await vi.waitFor(async () =>
        expect((await mine())[0].state).toBe("done"),
      );

      const cut = get().then((res) => res.arrayBuffer());
      cut.catch(() => {});
      await vi.waitFor(async () => expect(await mine()).toHaveLength(2), 4000);
      const [second] = await mine();
      expect(await jobs.stop("user-1", second.id)).toBe(true);
      await expect(cut).rejects.toThrow();
      await vi.waitFor(async () =>
        expect(await jobs.get("user-1", second.id)).toMatchObject({
          state: "stopped",
          seen: true,
        }),
      );
    } finally {
      speedLimits.setSource(async () => 0);
    }
  });

  it("moves files and removes the source", async () => {
    const from = folder("move-from");
    fs.writeFileSync(path.join(from, "m.txt"), "m");
    const to = folder("move-to");

    const done = await transfer({
      sourcePaths: [path.join(from, "m.txt")],
      destPath: path.join(to, "m.txt"),
      move: true,
    });
    expect(done.status, JSON.stringify(done)).toBe("success");
    expect(done.sourceDeleted).toBe(true);
    expect(fs.existsSync(path.join(to, "m.txt"))).toBe(true);
    expect(fs.existsSync(path.join(from, "m.txt"))).toBe(false);
  });

  it("fails cleanly when the source is missing", async () => {
    const done = await transfer({
      sourcePaths: [path.join(root, "nope", "gone.txt")],
      destPath: folder("missing-to"),
    });
    expect(done.status).not.toBe("success");
  });

  it("lists, cancels, retries and cleans up a transfer", async () => {
    const from = folder("cancel-from");
    fs.writeFileSync(
      path.join(from, "c.bin"),
      crypto.randomBytes(16 * 1024 * 1024),
    );
    const to = folder("cancel-to");
    const start = await server.request("POST", "/transferToHost", {
      body: {
        sourceSessionId: "src",
        destSessionId: "dst",
        sourcePaths: [path.join(from, "c.bin")],
        destPath: path.join(to, "c.bin"),
      },
    });
    expect(start.status).toBe(200);
    const { transferId } = start.body;

    const active = await server.request("GET", "/activeTransfers");
    expect(active.status).toBe(200);

    const cancel = await server.request(
      "POST",
      `/transferCancel/${transferId}`,
    );
    expect(cancel.status).toBe(200);
    const done = await waitForTransfer(transferId);
    expect(["cancelled", "success"]).toContain(done.status);

    const cleanup = await server.request(
      "POST",
      `/transferCleanup/${transferId}`,
    );
    expect(cleanup.status).toBeLessThan(500);

    const retry = await server.request("POST", `/transferRetry/${transferId}`);
    expect(retry.status).toBeLessThan(500);
    if (retry.status === 200 && retry.body.transferId) {
      await waitForTransfer(retry.body.transferId);
    }
  }, 60_000);

  it("refuses another user's transfer and unknown ids", async () => {
    const res = await server.request("GET", "/transferStatus/not-a-transfer");
    expect(res.status).toBe(404);
    const theirs = await server.request("POST", "/transferToHost", {
      user: "user-2",
      body: {
        sourceSessionId: "src",
        destSessionId: "dst",
        sourcePaths: [root],
        destPath: root,
      },
    });
    expect(theirs.status).toBe(400);
  });
});
