import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { ftpProtocol } from "../../../features/file-manager/remote-fs/ftp.js";
import { smbProtocol } from "../../../features/file-manager/remote-fs/smb.js";
import { Command } from "../../../features/file-manager/remote-fs/smb/wire.js";
import type { RemoteFs } from "../../../features/file-manager/remote-fs/types.js";
import { webdavProtocol } from "../../../features/file-manager/remote-fs/webdav.js";
import { startFtpServer } from "../../fixtures/local-ftp-server.js";
import { SmbServer, type SmbServerOptions } from "./smb-server.js";
import { fakeDav, type DavFaults } from "./webdav-server.js";

/** A file that is there stays whole until the new one is complete. */

const OLD = "the old file";
const login = { host: "127.0.0.1", username: "box", password: "secret" };
const cleanup: Array<() => unknown> = [];

afterEach(async () => {
  for (const done of cleanup.splice(0).reverse()) await done();
});

const text = (value: string) => Readable.from([Buffer.from(value)]);

/** Some data, and then the browser is gone. */
const cutOff = () =>
  Readable.from(
    (async function* () {
      yield randomBytes(300_000);
      await new Promise((go) => setTimeout(go, 50));
      throw new Error("The browser left");
    })(),
  );

type FtpFaults = NonNullable<Parameters<typeof startFtpServer>[0]["faults"]>;

async function ftp(faults: FtpFaults = {}) {
  const root = mkdtempSync(join(tmpdir(), "ftp-safe-"));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const at = (path: string) => join(root, path);
  writeFileSync(at("a.txt"), OLD, { mode: 0o640 });
  chmodSync(at("a.txt"), 0o640);
  const server = await startFtpServer({ root, faults });
  cleanup.push(() => server.close());
  const fs = await ftpProtocol.open(login, {
    port: server.port,
    secure: "none",
    allowSelfSigned: false,
  });
  cleanup.push(() => fs.close());
  return { fs, at, server, faults, names: () => readdirSync(root).sort() };
}

describe("FTP uploads", () => {
  it("replaces a file and keeps its mode", async () => {
    const { fs, at, names } = await ftp();
    await fs.uploadFrom(text("new"), "/a.txt");
    expect(readFileSync(at("a.txt"), "utf8")).toBe("new");
    expect(statSync(at("a.txt")).mode & 0o777).toBe(0o640);
    expect(names()).toEqual(["a.txt"]);
  });

  it.each<[string, FtpFaults, () => Readable, RegExp]>([
    ["the browser leaves", {}, cutOff, /browser left/],
    ["the disk is full", { room: 5 }, () => text("longer"), /out of space/],
    ["bytes get lost", { loses: 1 }, () => text("new"), /whole file/],
  ])("keeps the old file when %s", async (_name, faults, body, error) => {
    const { fs, at, names } = await ftp(faults);
    await expect(fs.uploadFrom(body(), "/a.txt")).rejects.toThrow(error);
    expect(readFileSync(at("a.txt"), "utf8")).toBe(OLD);
    expect(names()).toEqual(["a.txt"]);
    // Nothing is left of a new file either, and the session goes on.
    await expect(fs.uploadFrom(body(), "/new.txt")).rejects.toThrow(error);
    await expect.poll(names).toEqual(["a.txt"]);
    expect((await fs.list("/")).map(({ name }) => name)).toEqual(["a.txt"]);
  });

  it("keeps the old file when the connection drops", async () => {
    const { fs, at, names, faults, server } = await ftp();
    faults.onStore = () => setTimeout(() => server.drop(), 20);
    const source = new PassThrough();
    source.write(randomBytes(300_000));
    await expect(fs.uploadFrom(source, "/a.txt")).rejects.toThrow();
    expect(readFileSync(at("a.txt"), "utf8")).toBe(OLD);
    await expect.poll(names).toEqual(["a.txt"]);
    // The next call logs in again.
    expect(await fs.list("/")).toHaveLength(1);
  });

  it("works on a server that never renames over a file", async () => {
    const { fs, at, names } = await ftp({ neverReplaces: true });
    await fs.uploadFrom(text("new"), "/a.txt");
    expect(readFileSync(at("a.txt"), "utf8")).toBe("new");
    expect(names()).toEqual(["a.txt"]);
  });

  it("writes into the file where the folder takes no new ones", async () => {
    const { fs, at } = await ftp({ noNewFiles: true });
    await fs.uploadFrom(text("new"), "/a.txt");
    expect(readFileSync(at("a.txt"), "utf8")).toBe("new");
  });

  it("replaces what a link points at, not the link", async () => {
    const { fs, at } = await ftp();
    symlinkSync("a.txt", at("link"));
    await fs.uploadFrom(text("new"), "/link");
    expect(lstatSync(at("link")).isSymbolicLink()).toBe(true);
    expect(readFileSync(at("a.txt"), "utf8")).toBe("new");
  });

  it.each([{}, { noSize: true }])(
    "refuses a taken name with overwrite off (%j)",
    async (faults) => {
      const { fs, at } = await ftp(faults);
      mkdirSync(at("folder"));
      for (const path of ["/a.txt", "/folder"]) {
        await expect(
          fs.uploadFrom(text("new"), path, false),
        ).rejects.toMatchObject({ name: "RemoteStopError" });
      }
      await expect(fs.uploadFrom(text("new"), "/folder")).rejects.toThrow(
        /folder with that name/,
      );
      await expect(fs.rename("/folder", "/a.txt")).rejects.toThrow(
        /already there/,
      );
      expect(readFileSync(at("a.txt"), "utf8")).toBe(OLD);
      await fs.uploadFrom(text("new"), "/b.txt", false);
      expect(readFileSync(at("b.txt"), "utf8")).toBe("new");
    },
  );

  it.each([1, undefined])(
    "lists while a file is on its way (connections: %s)",
    async (connections) => {
      const { fs, at } = await ftp({ connections });
      const source = new PassThrough();
      source.write("half ");
      const sent = fs.uploadFrom(source, "/slow.txt");
      const listed = fs.list("/");
      // A server that allows one connection does one thing after the other.
      if (connections) source.end("done");
      expect((await listed).length).toBeGreaterThan(0);
      if (!connections) source.end("done");
      await sent;
      expect(readFileSync(at("slow.txt"), "utf8")).toMatch(/^half done/);
    },
  );
});

describe("FTP deletes", () => {
  it("takes a link away and leaves what it points at", async () => {
    const { fs, at } = await ftp();
    for (const dir of ["keep", "gone", "gone/sub"]) mkdirSync(at(dir));
    for (const file of ["keep/x", "gone/y", "gone/sub/z"]) {
      writeFileSync(at(file), "x");
    }
    symlinkSync("../keep", at("gone/inner"));
    symlinkSync("keep", at("top"));
    await fs.remove("/gone", true);
    // Called a folder by mistake, as an old listing may.
    await fs.remove("/top", true);
    expect(existsSync(at("gone"))).toBe(false);
    expect(existsSync(at("top"))).toBe(false);
    expect(readFileSync(at("keep/x"), "utf8")).toBe("x");
  });
});

async function smb(options: SmbServerOptions = {}) {
  const server = await new SmbServer(options).listen();
  cleanup.push(() => server.close());
  server.media.set("a.txt", Buffer.from(OLD));
  server.rights.set("a.txt", "only luke");
  const fs = await smbProtocol.open(login, {
    port: server.port,
    share: "media",
    domain: "WORKGROUP",
  });
  cleanup.push(() => fs.close());
  return { fs, server, names: () => [...server.media.keys()].sort() };
}

describe("SMB uploads", () => {
  it("replaces a file and keeps its rights", async () => {
    const { fs, server, names } = await smb();
    await fs.uploadFrom(text("new"), "/a.txt");
    expect(server.media.get("a.txt")!.toString()).toBe("new");
    expect(server.rights.get("a.txt")).toBe("only luke");
    expect(names()).toEqual(["", "a.txt"]);
  });

  const DISK_FULL = 0xc000007f;
  const DENIED = 0xc0000022;

  it.each<[string, SmbServerOptions, () => Readable, RegExp]>([
    ["the browser leaves", {}, cutOff, /browser left/],
    [
      "the disk is full",
      {
        refuse: (command) =>
          command === Command.write ? DISK_FULL : undefined,
      },
      () => text("new"),
      /out of space/,
    ],
  ])("keeps the old file when %s", async (_name, options, body, error) => {
    const { fs, server, names } = await smb(options);
    for (const path of ["/a.txt", "/new.txt"]) {
      await expect(fs.uploadFrom(body(), path)).rejects.toThrow(error);
      expect(server.media.get("a.txt")!.toString()).toBe(OLD);
      expect(names()).toEqual(["", "a.txt"]);
    }
    await fs.ping();
  });

  it("removes the new file when the old one can't be replaced", async () => {
    const { fs, server, names } = await smb({
      refuse: (command, path) =>
        command === Command.setInfo && path.endsWith(".termix-part")
          ? DENIED
          : undefined,
    });
    // The part can't be deleted either then, so only the old file counts.
    await expect(fs.uploadFrom(text("new"), "/a.txt")).rejects.toThrow();
    expect(server.media.get("a.txt")!.toString()).toBe(OLD);
    expect(names()).toContain("a.txt");
  });

  it("writes into the file where the folder takes no new ones", async () => {
    const { fs, server } = await smb({
      refuse: (command) => (command === Command.create ? DENIED : undefined),
    });
    await fs.uploadFrom(text("new"), "/a.txt");
    expect(server.media.get("a.txt")!.toString()).toBe("new");
  });

  it("refuses a taken name with overwrite off, and a folder always", async () => {
    const { fs, server } = await smb();
    server.media.set("folder", null);
    for (const path of ["/a.txt", "/folder"]) {
      await expect(fs.uploadFrom(text("new"), path, false)).rejects.toThrow(
        /already there/,
      );
    }
    await expect(fs.uploadFrom(text("new"), "/folder")).rejects.toThrow(
      /folder with that name/,
    );
    expect(server.media.get("a.txt")!.toString()).toBe(OLD);
  });

  it("writes through a link and never deletes behind one", async () => {
    const { fs, server } = await smb();
    server.links.add("a.txt");
    await fs.uploadFrom(text("new"), "/a.txt");
    expect(server.media.get("a.txt")!.toString()).toBe("new");
    server.media.set("dir", null);
    server.media.set("dir\\keep", Buffer.from("x"));
    server.links.add("dir");
    // The server refuses to delete a folder with something in it, so the
    // attempt itself shows that the folder was not opened.
    await expect(fs.remove("/dir", true)).rejects.toThrow(/not empty/);
    expect(server.media.has("dir\\keep")).toBe(true);
  });
});

describe("SMB deletes on a server that hides its links", () => {
  async function linkedShare() {
    const share = await smb();
    for (const dir of ["keep", "keep\\in", "gone", "gone\\sub"]) {
      share.server.media.set(dir, null);
    }
    share.server.media.set("keep\\x", Buffer.from("x"));
    share.server.media.set("gone\\y", Buffer.from("y"));
    return share;
  }

  it.each(["gone\\sub\\link", "beside"])(
    "never deletes behind the link %s",
    async (link) => {
      const { fs, server } = await linkedShare();
      server.hidden.set(link, "keep");
      const asked = link === "beside" ? "/beside" : "/gone";
      await expect(fs.remove(asked, true)).rejects.toThrow(/looks like a link/);
      expect(server.media.has("keep\\x")).toBe(true);
      expect(server.media.has("keep\\in")).toBe(true);
    },
  );

  it("deletes a plain folder and a link to an empty one", async () => {
    const { fs, server, names } = await linkedShare();
    server.hidden.set("gone\\empty", "keep\\in");
    await fs.remove("/gone", true);
    expect(server.hidden.size).toBe(0);
    expect(names()).toEqual(["", "a.txt", "keep", "keep\\in", "keep\\x"]);
  });
});

async function dav(faults: DavFaults = {}, path = "/dav") {
  const { server, files, dirs } = fakeDav(path, faults);
  await new Promise<void>((go) => server.listen(0, "127.0.0.1", go));
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  files.set("/a.txt", Buffer.from(OLD));
  const fs: RemoteFs = await webdavProtocol.open(login, {
    port: (server.address() as AddressInfo).port,
    https: false,
    basePath: path,
    allowSelfSigned: false,
  });
  cleanup.push(() => fs.close());
  return { fs, files, dirs, names: () => [...files.keys()].sort() };
}

describe("WebDAV uploads", () => {
  it.each<DavFaults>([{}, { noCopy: true }])(
    "replaces a file and leaves nothing behind (%j)",
    async (faults) => {
      const { fs, files, names } = await dav(faults);
      await fs.uploadFrom(text("new"), "/a.txt");
      expect(files.get("/a.txt")!.toString()).toBe("new");
      expect(names()).toEqual(["/a.txt"]);
    },
  );

  it.each<[string, DavFaults, () => Readable, RegExp]>([
    ["the browser leaves", {}, cutOff, /browser left/],
    ["the disk is full", { room: 5 }, () => text("longer"), /out of space/],
    ["bytes get lost", { loses: 1 }, () => text("new"), /whole file/],
    ["writing is refused", { readOnly: true }, () => text("new"), /denied/],
  ])("keeps the old file when %s", async (_name, faults, body, error) => {
    const { fs, files, names } = await dav(faults);
    for (const path of ["/a.txt", "/new.txt"]) {
      await expect(fs.uploadFrom(body(), path)).rejects.toThrow(error);
      expect(files.get("/a.txt")!.toString()).toBe(OLD);
      expect(names()).toEqual(["/a.txt"]);
    }
  });

  it("refuses a taken name with overwrite off, and a folder always", async () => {
    const { fs, files, dirs } = await dav();
    dirs.add("/folder");
    for (const path of ["/a.txt", "/folder"]) {
      await expect(fs.uploadFrom(text("new"), path, false)).rejects.toThrow(
        /already there/,
      );
    }
    await expect(fs.uploadFrom(text("new"), "/folder")).rejects.toThrow(
      /folder with that name/,
    );
    await expect(fs.rename("/folder", "/a.txt")).rejects.toThrow(
      /already there/,
    );
    expect(files.get("/a.txt")!.toString()).toBe(OLD);
  });
});
