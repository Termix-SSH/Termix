import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createFilesService } from "../../../features/file-manager/service.js";
import { dialHost } from "../../fixtures/local-ssh-server.js";
import { startLiveHost, type LiveHost } from "./helpers.js";

let live: LiveHost;
let dir: string;
const at = (...name: string[]) => path.join(dir, ...name);
const put = (name: string, text = name) => fs.writeFileSync(at(name), text);
const read = (name: string) => fs.readFileSync(at(name), "utf8");

beforeAll(async () => {
  live = await startLiveHost();
});
afterAll(() => live.close());
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(live.root, "it's "));
  delete live.ssh.faults.renameReplaces;
  delete live.ssh.faults.room;
});

describe.skipIf(process.platform === "win32")("names that are taken", () => {
  // Some servers replace what is there without a word.
  beforeEach(() => {
    live.ssh.faults.renameReplaces = true;
    put("a");
    put("b");
  });

  it("does not rename over another file", async () => {
    const body = { oldPath: at("a"), newName: "b" };
    expect((await live.post("/renameItem", body, "PUT")).status).toBe(409);
    expect(read("b")).toBe("b");
    expect(read("a")).toBe("a");
  });

  it("does not move over another file", async () => {
    const body = { oldPath: at("a"), newPath: at("b") };
    const res = await live.post("/moveItem", body, "PUT");
    expect(res.status).toBeGreaterThanOrEqual(400);
    const batch = await live.post("/transferItems", {
      operation: "move",
      directory: dir,
      items: [{ source: at("a"), name: "b", overwrite: false }],
    });
    expect(batch.body.results).toEqual([false]);
    expect(read("b")).toBe("b");
    expect(read("a")).toBe("a");
  });

  it("renames to another case, but not over a file with that name", async () => {
    const rename = () =>
      live.post("/renameItem", { oldPath: at("a"), newName: "A" }, "PUT");
    put("A");
    expect((await rename()).status).toBe(409);
    expect(read("A")).toBe("A");
    fs.rmSync(at("A"));
    expect((await rename()).status).toBe(200);
    expect(read("A")).toBe("a");
  });
});

describe.skipIf(process.platform === "win32")("special permission bits", () => {
  const mode = () => (fs.statSync(at("f")).mode & 0o7777).toString(8);
  const change = (permissions: string) =>
    live.post("/changePermissions", { path: at("f"), permissions });

  it.each([false, true])("stay with three digits, shell: %s", async (shell) => {
    fs.mkdirSync(at("f"));
    fs.chmodSync(at("f"), 0o3755);
    const stub = live.ssh.faults;
    stub.noSftp = shell;
    if (shell) await live.connect();
    try {
      expect((await change("750")).status).toBe(200);
      expect(mode()).toBe("3750");
      expect((await change("1700")).status).toBe(200);
      expect(mode()).toBe(shell ? "3700" : "1700");
    } finally {
      stub.noSftp = false;
      if (shell) await live.connect();
    }
  });

  it("show in the listing", async () => {
    put("f");
    fs.chmodSync(at("f"), 0o4755);
    fs.mkdirSync(at("d"));
    fs.chmodSync(at("d"), 0o1776);
    const res = await live.server.request(
      "GET",
      `/listFiles?sessionId=s1&path=${encodeURIComponent(dir)}`,
    );
    const shown = Object.fromEntries(
      res.body.files.map((file: { name: string; permissions: string }) => [
        file.name,
        file.permissions,
      ]),
    );
    expect(shown).toEqual({ f: "-rwsr-xr-x", d: "drwxrwxrwT" });
  });
});

describe.skipIf(process.platform === "win32")("deleting a link", () => {
  beforeEach(() => {
    fs.mkdirSync(at("folder"));
    put("folder/keep");
    fs.symlinkSync(at("folder"), at("link"));
  });

  it.each([true, false])(
    "never touches the folder behind it, permanent: %s",
    async (permanent) => {
      const res = await live.post(
        "/deleteItem",
        { path: `${at("link")}/`, isDirectory: true, permanent },
        "DELETE",
      );
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(fs.existsSync(at("link"))).toBe(false);
      expect(read("folder/keep")).toBe("folder/keep");
    },
  );

  it.each(["/", "//", "/x/..", "."])("refuses %s", async (target) => {
    for (const permanent of [true, false]) {
      const body = { path: target, isDirectory: true, permanent };
      const res = await live.post("/deleteItem", body, "DELETE");
      expect(res.status).toBe(409);
    }
  });
});

describe.skipIf(process.platform === "win32")("the trash", () => {
  const trash = () => path.join(live.root, ".termix-trash");
  const remove = () => live.post("/deleteItem", { path: at("a") }, "DELETE");

  it("is closed to other people", async () => {
    put("a");
    expect((await remove()).status).toBe(200);
    expect(fs.statSync(trash()).mode & 0o777).toBe(0o700);
  });

  it("leaves the file when it can't note where it was", async () => {
    put("a");
    live.ssh.faults.room = 0;
    expect((await remove()).status).toBe(409);
    expect(read("a")).toBe("a");
  });
});

describe.skipIf(process.platform === "win32")("sessions", () => {
  it("closes the old connection when the same session signs in again", async () => {
    const before = live.ssh.connections();
    await live.connect();
    await live.connect();
    await expect.poll(() => live.ssh.connections()).toBe(before);
  });

  it("asks for a name on a host that is saved without one", async () => {
    const res = await live.server.request("POST", "/connect", {
      body: {
        sessionId: "s2",
        hostId: 2,
        ip: "127.0.0.1",
        port: live.ssh.port,
        username: "$ask",
      },
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Type the username to log in as");
  });

  it("keeps the saved file of another plugin's write on a full disk", async () => {
    put("a", "old");
    const { client, dispose } = await dialHost({
      ip: "127.0.0.1",
      port: live.ssh.port,
      username: "tester",
    });
    const files = createFilesService({
      ssh: {
        withConnection: (
          _host: number,
          _options: unknown,
          run: (value: unknown) => unknown,
        ) => run(client),
      },
    } as never);
    live.ssh.faults.room = 1;
    await expect(files.write(1, at("a"), "a longer text")).rejects.toThrow();
    expect(read("a")).toBe("old");
    delete live.ssh.faults.room;
    await files.write(1, at("a"), "new");
    expect(read("a")).toBe("new");
    fs.symlinkSync(dir, at("link"));
    await files.delete(1, at("link"));
    expect(fs.existsSync(at("link"))).toBe(false);
    dispose();
  });
});
