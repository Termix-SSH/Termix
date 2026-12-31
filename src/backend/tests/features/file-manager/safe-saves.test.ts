import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { startLiveHost, type LiveHost } from "./helpers.js";

let live: LiveHost;
let dir: string;
let file: string;
const realPath = process.env.PATH;
const NAME = 'it\'s -a "file"\n$(x).txt';
const OLD = "the old content\n".repeat(200);

const read = (name = file) => fs.readFileSync(name, "utf8");
/** Nothing of the upload may stay behind. */
const names = () => fs.readdirSync(dir).sort();

beforeAll(async () => {
  live = await startLiveHost();
});
afterAll(() => live.close());

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(live.root, "case "));
  file = path.join(dir, NAME);
  fs.writeFileSync(file, OLD);
});
afterEach(() => {
  process.env.PATH = realPath;
  for (const key of Object.keys(live.ssh.faults))
    delete live.ssh.faults[key as keyof typeof live.ssh.faults];
});

const save = (content: string, more: Record<string, unknown> = {}) =>
  live.post("/writeFile", { path: file, content, ...more });

/** Puts a program in front of the host's own. */
function fakeProgram(name: string, script: string) {
  const bin = fs.mkdtempSync(path.join(live.root, "bin-"));
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`, {
    mode: 0o755,
  });
  process.env.PATH = `${bin}:${realPath}`;
}

describe.skipIf(process.platform === "win32")("saving a file", () => {
  it("keeps the mode, the inode and a second name", async () => {
    fs.chmodSync(file, 0o2751);
    const twin = path.join(dir, "twin");
    fs.linkSync(file, twin);
    const before = fs.statSync(file);
    const res = await save("new");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = fs.statSync(file);
    expect(read()).toBe("new");
    expect(read(twin)).toBe("new");
    expect(after.ino).toBe(before.ino);
    expect(after.mode).toBe(before.mode);
    expect(names()).toEqual([NAME, "twin"].sort());
  });

  it("follows a link and keeps it", async () => {
    const link = path.join(dir, "link");
    fs.symlinkSync(NAME, link);
    const res = await live.post("/writeFile", { path: link, content: "new" });
    expect(res.status).toBe(200);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(read()).toBe("new");
  });

  it("makes a new file and an empty one", async () => {
    fs.rmSync(file);
    expect((await save("new")).status).toBe(200);
    expect(read()).toBe("new");
    expect((await save("")).status).toBe(200);
    expect(read()).toBe("");
  });

  it("keeps the old file when the disk is full", async () => {
    live.ssh.faults.prefix = "trap '' XFSZ; ulimit -f 8; ";
    const res = await save("x".repeat(100_000));
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("Could not write the new content");
    expect(read()).toBe(OLD);
    expect(names()).toEqual([NAME]);
  });

  it("puts the old content back when the last step fails", async () => {
    // Writes half a file, then fails, as a disk that fills up does.
    fakeProgram(
      "cat",
      `case "$1" in */new) printf half; exit 1;; esac; exec /bin/cat "$@"`,
    );
    const res = await save("y".repeat(100));
    expect(res.status).toBe(422);
    expect(read()).toBe(OLD);
    expect(names()).toEqual([NAME]);
  });

  it("keeps the old file when the connection drops", async () => {
    // The host sees a normal end of input, only shorter.
    fakeProgram(
      "cat",
      `[ $# -gt 0 ] || { head -c 10; exit 0; }; /bin/cat "$@"`,
    );
    const res = await save("z".repeat(100_000));
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("not complete");
    expect(read()).toBe(OLD);
  });

  it("refuses to save over a change by someone else", async () => {
    const opened = await live.server.request(
      "GET",
      `/readFile?sessionId=s1&path=${encodeURIComponent(file)}`,
    );
    expect(opened.body.version).toBeTruthy();
    const mine = { expected: opened.body.version };
    const first = await save("first person", mine);
    expect(first.status).toBe(200);
    const second = await save("second", mine);
    expect(second.status).toBe(409);
    expect(second.body.conflict).toBe(true);
    expect(read()).toBe("first person");
    // The version of the last save is good for the next one.
    const next = { expected: first.body.version };
    expect((await save("again", next)).status).toBe(200);
    expect((await save("forced")).status).toBe(200);
  });

  it("says why a folder can't be saved over", async () => {
    const res = await live.post("/writeFile", { path: dir, content: "x" });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("Is a directory");
  });

  describe("on a host with SFTP only", () => {
    beforeEach(() => {
      live.ssh.faults.noShell = true;
    });

    it("replaces the file and keeps its mode", async () => {
      fs.chmodSync(file, 0o640);
      const res = await save("new");
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(read()).toBe("new");
      expect(fs.statSync(file).mode & 0o7777).toBe(0o640);
      expect(names()).toEqual([NAME]);
    });

    it("keeps the old file when the disk is full", async () => {
      live.ssh.faults.room = 10;
      expect((await save("x".repeat(1000))).status).toBeGreaterThan(400);
      expect(read()).toBe(OLD);
      expect(names()).toEqual([NAME]);
    });

    it("puts the old file back when the new one can't take its name", async () => {
      let tries = 0;
      live.ssh.faults.refuseRename = (to) => to === file && tries++ === 0;
      expect((await save("new")).status).toBeGreaterThan(400);
      expect(tries).toBeGreaterThan(0);
      expect(read()).toBe(OLD);
      expect(names()).toEqual([NAME]);
    });

    it("keeps the old file when the connection drops", async () => {
      live.ssh.faults.onWrite = () => {
        live.ssh.drop();
      };
      expect((await save("x".repeat(1000))).status).toBeGreaterThan(400);
      expect(read()).toBe(OLD);
      await live.connect();
    });
  });
});

describe.skipIf(process.platform === "win32")("uploading a file", () => {
  const big = Buffer.alloc(700_000, "line\nwith \0 bytes\n");
  const upload = (content = big, fields: Record<string, string> = {}) =>
    live.upload(dir, "up it's.bin", content, fields);
  const target = () => path.join(dir, "up it's.bin");
  const sameAs = (content: Buffer) =>
    expect(fs.readFileSync(target()).equals(content)).toBe(true);

  it("makes a new file, an empty one, and replaces one with its mode kept", async () => {
    expect((await upload()).status).toBe(200);
    sameAs(big);
    fs.chmodSync(target(), 0o751);
    expect((await upload(Buffer.from("short"))).status).toBe(200);
    sameAs(Buffer.from("short"));
    expect(fs.statSync(target()).mode & 0o777).toBe(0o751);
    expect((await upload(Buffer.alloc(0))).status).toBe(200);
    sameAs(Buffer.alloc(0));
    expect(names()).toEqual([NAME, "up it's.bin"].sort());
  });

  it("answers 409 when the name is taken", async () => {
    fs.writeFileSync(target(), OLD);
    expect((await upload(big, { overwrite: "false" })).status).toBe(409);
    expect(read(target())).toBe(OLD);
  });

  it.each([true, false])(
    "leaves nothing half written on a full disk, over a file: %s",
    async (over) => {
      if (over) fs.writeFileSync(target(), OLD);
      live.ssh.faults.room = 200_000;
      expect((await upload()).status).toBeGreaterThan(400);
      expect(names()).toEqual(over ? [NAME, "up it's.bin"].sort() : [NAME]);
      if (over) expect(read(target())).toBe(OLD);
    },
  );

  it("keeps the old file when the connection drops", async () => {
    fs.writeFileSync(target(), OLD);
    live.ssh.faults.onWrite = () => {
      live.ssh.drop();
    };
    expect((await upload()).status).toBeGreaterThanOrEqual(400);
    expect(read(target())).toBe(OLD);
    delete live.ssh.faults.onWrite;
    await live.connect();
    // Signing in again removes what the lost connection left.
    await vi.waitFor(() =>
      expect(names()).toEqual([NAME, "up it's.bin"].sort()),
    );
  });

  /** Sends half an upload and hangs up. */
  async function hangUp(started: () => boolean) {
    const boundary = "b0undary";
    const req = http.request(`${live.server.baseUrl}/uploadFileStream`, {
      method: "POST",
      headers: {
        "x-test-user": "user-1",
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
    });
    req.on("error", () => {});
    for (const [name, value] of [
      ["sessionId", "s1"],
      ["path", dir],
    ])
      req.write(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      );
    req.write(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="up it's.bin"\r\n\r\n`,
    );
    req.write(big);
    await vi.waitFor(() => expect(started()).toBe(true));
    req.destroy();
  }

  it.each([true, false])(
    "cleans up after a cancelled upload, over a file: %s",
    async (over) => {
      if (over) fs.writeFileSync(target(), OLD);
      let writes = 0;
      live.ssh.faults.onWrite = () => void writes++;
      await hangUp(() => writes > 2);
      const left = over ? [NAME, "up it's.bin"].sort() : [NAME];
      await vi.waitFor(() => expect(names()).toEqual(left));
      if (over) expect(read(target())).toBe(OLD);
    },
  );

  it("cleans up when a part can't be made and the shell does the work", async () => {
    // A file the login may write in a folder it may not.
    if (process.getuid?.() === 0) return;
    fs.writeFileSync(target(), OLD);
    fs.chmodSync(dir, 0o555);
    try {
      expect((await upload()).status).toBe(200);
      sameAs(big);
      fs.writeFileSync(target(), OLD);
      live.ssh.faults.prefix = "trap '' XFSZ; ulimit -f 8; ";
      expect((await upload()).status).toBe(422);
      expect(read(target())).toBe(OLD);
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });

  it("refuses to write through a link below the chosen folder", async () => {
    const outside = fs.mkdtempSync(path.join(live.root, "outside-"));
    fs.symlinkSync(outside, path.join(dir, "link"));
    const res = await live.upload(path.join(dir, "link"), "a.txt", big, {
      uploadRoot: dir,
    });
    expect(res.status).toBe(400);
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  describe("in chunks", () => {
    const send = async (
      offset: number,
      text: string,
      total: number,
      more: Record<string, string> = {},
    ) => {
      const query = new URLSearchParams({
        sessionId: "s1",
        path: dir,
        fileName: "up it's.bin",
        offset: String(offset),
        totalSize: String(total),
        ...more,
      });
      const res = await fetch(
        `${live.server.baseUrl}/uploadFileChunk?${query}`,
        {
          method: "POST",
          headers: {
            "x-test-user": "user-1",
            "content-type": "application/octet-stream",
          },
          body: text,
        },
      );
      return { status: res.status, body: await res.json() };
    };

    it("replaces a file only with the last chunk", async () => {
      fs.writeFileSync(target(), OLD);
      expect((await send(0, "first ", 12)).body.complete).toBe(false);
      expect(read(target())).toBe(OLD);
      expect((await send(6, "second", 12)).body.complete).toBe(true);
      expect(read(target())).toBe("first second");
      expect(names()).toEqual([NAME, "up it's.bin"].sort());
    });

    it("refuses chunks out of order and those of a lost upload", async () => {
      fs.writeFileSync(target(), OLD);
      expect((await send(6, "second", 12)).status).toBe(409);
      expect((await send(0, "first ", 18)).status).toBe(200);
      expect((await send(12, "third ", 18)).status).toBe(409);
      expect(read(target())).toBe(OLD);
    });

    it("drops the old part when the upload starts again", async () => {
      await send(0, "first ", 12);
      await send(0, "First ", 12);
      expect((await send(6, "second", 12)).status).toBe(200);
      expect(read(target())).toBe("First second");
      expect(names()).toEqual([NAME, "up it's.bin"].sort());
    });

    it("drops the part when no more chunks come", async () => {
      fs.writeFileSync(target(), OLD);
      const real = globalThis.setTimeout;
      const giveUps: (() => void)[] = [];
      const spy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
        run: () => void,
        ms?: number,
      ) => {
        if (ms === 6 * 60 * 60_000) giveUps.push(run);
        return real(run, ms);
      }) as typeof setTimeout);
      try {
        await send(0, "first ", 12);
      } finally {
        spy.mockRestore();
      }
      expect(names()).toHaveLength(3);
      expect(giveUps).toHaveLength(1);
      giveUps[0]();
      await vi.waitFor(() =>
        expect(names()).toEqual([NAME, "up it's.bin"].sort()),
      );
      expect((await send(6, "second", 12)).status).toBe(409);
      expect(read(target())).toBe(OLD);
    });

    it("keeps the old file on a full disk", async () => {
      fs.writeFileSync(target(), OLD);
      await send(0, "first ", 12);
      live.ssh.faults.room = 2;
      expect((await send(6, "second", 12)).status).toBeGreaterThan(409);
      expect(read(target())).toBe(OLD);
      expect(names()).toEqual([NAME, "up it's.bin"].sort());
    });

    it("answers 409 for a taken name, and makes an empty file", async () => {
      expect((await send(0, "", 0)).status).toBe(200);
      expect(read(target())).toBe("");
      const taken = await send(0, "a", 1, { overwrite: "false" });
      expect(taken.status).toBe(409);
    });
  });
});
