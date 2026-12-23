import { randomBytes } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import {
  locate,
  smbProtocol,
  toItem,
} from "../../../features/file-manager/remote-fs/smb.js";
import { SmbConnection } from "../../../features/file-manager/remote-fs/smb/connection.js";
import { readShares } from "../../../features/file-manager/remote-fs/smb/shares.js";
import {
  Command,
  SmbStatusError,
} from "../../../features/file-manager/remote-fs/smb/wire.js";
import type { RemoteFs } from "../../../features/file-manager/remote-fs/types.js";
import { manifest } from "./helpers.js";
import {
  rpcAnswer,
  shareAnswer,
  SmbServer,
  type SmbServerOptions,
} from "./smb-server.js";

let server: SmbServer | null = null;
let files: RemoteFs | null = null;

async function start(options: SmbServerOptions = {}): Promise<SmbServer> {
  server = await new SmbServer(options).listen();
  return server;
}

async function open(
  options: SmbServerOptions = {},
  login: { username?: string; password?: string; share?: string } = {},
): Promise<{ fs: RemoteFs; server: SmbServer }> {
  const at = await start(options);
  files = await smbProtocol.open(
    {
      host: "127.0.0.1",
      username: login.username ?? "box",
      password: login.password ?? "secret",
    },
    { port: at.port, share: login.share ?? "media", domain: "WORKGROUP" },
  );
  return { fs: files, server: at };
}

async function read(fs: RemoteFs, path: string, from = 0): Promise<Buffer> {
  const parts: Buffer[] = [];
  await fs.downloadTo(
    new Writable({
      write(chunk: Buffer, _encoding, done) {
        parts.push(Buffer.from(chunk));
        done();
      },
    }),
    path,
    from,
  );
  return Buffer.concat(parts);
}

afterEach(async () => {
  files?.close();
  files = null;
  await server?.close();
  server = null;
});

describe("smb rows and paths", () => {
  const when = new Date("2026-11-20T10:00:00Z");
  const entry = {
    name: "report.pdf",
    size: 1234,
    modified: when,
    isDirectory: false,
    readOnly: true,
    isLink: false,
  };

  it("turns entries into list rows", () => {
    expect(toItem(entry, "/docs")).toMatchObject({
      name: "report.pdf",
      type: "file",
      size: 1234,
      path: "/docs/report.pdf",
      permissions: "-r--r--r--",
      modifiedTimestamp: Math.floor(when.getTime() / 1000),
    });
    expect(
      toItem(
        { ...entry, name: "photos", isDirectory: true, modified: null },
        "/",
      ),
    ).toMatchObject({
      type: "directory",
      size: undefined,
      path: "/photos",
      modified: "",
    });
  });

  it("finds the share and the path in it", () => {
    expect(locate("/a/b c/./d", "media")).toEqual({
      share: "media",
      path: "a\\b c\\d",
    });
    expect(locate("/media/a", "")).toEqual({ share: "media", path: "a" });
    expect(locate("/", "")).toEqual({ share: "", path: "" });
    for (const bad of ["/a/../b", "/a\\b", "/a\0b"]) {
      expect(() => locate(bad, "media")).toThrow(/does not allow/);
    }
  });

  it("says what a status means", () => {
    expect(new SmbStatusError(0xc000006d, "connect").message).toBe(
      "Could not connect: the login was refused",
    );
    expect(new SmbStatusError(0xdeadbeef, "read").message).toBe(
      "Could not read: status 0xdeadbeef",
    );
  });

  it("reads its settings and refuses a path as the share", async () => {
    const mock = createMockCtx({ pluginId: manifest.id, manifest });
    const settings = await smbProtocol.readSettings(mock.ctx, 7);
    expect(settings).toEqual({ port: 445, share: "", domain: "WORKGROUP" });
    expect(smbProtocol.port(settings)).toBe(445);
    await expect(
      smbProtocol.open(
        { host: "127.0.0.1", username: "", password: "" },
        { ...settings, share: "a/b" },
      ),
    ).rejects.toThrow(/share name/);
  });
});

describe("smb client", () => {
  it.each<[string, SmbServerOptions]>([
    ["2.1 signed", { dialect: 0x0210 }],
    ["2.1 without large reads", { dialect: 0x0210, capabilities: 0 }],
    ["3.0 signed", { dialect: 0x0300 }],
    ["3.0 encrypted", { dialect: 0x0300, cipher: 1, encrypt: true }],
    ["3.0.2 encrypted", { dialect: 0x0302, cipher: 1, encrypt: true }],
    ["3.1.1 signed", {}],
    ["3.1.1 AES-128-CCM", { cipher: 1, encrypt: true }],
    ["3.1.1 AES-128-GCM", { cipher: 2, encrypt: true }],
    ["3.1.1 AES-256-CCM", { cipher: 3, encrypt: true }],
    ["3.1.1 AES-256-GCM", { cipher: 4, encrypt: true }],
    ["a server that sends no time", { sendTime: false }],
    ["reads that take longer", { interim: true }],
  ])("copies, lists, renames and deletes over %s", async (_name, options) => {
    const { fs, server } = await open({ ...options, pageRows: 2 });
    const data = randomBytes(2_500_000);
    await fs.mkdir("/a/b");
    await fs.mkdir("/a/b");
    await fs.uploadFrom(
      Readable.from([data.subarray(0, 100_000), data.subarray(100_000)]),
      "/a/big.bin",
    );
    await fs.uploadFrom(Readable.from([]), "/a/empty");
    expect(server.media.get("a\\big.bin")!.equals(data)).toBe(true);
    expect(await fs.size("/a/big.bin")).toBe(data.length);
    expect((await read(fs, "/a/big.bin")).equals(data)).toBe(true);
    expect(await read(fs, "/a/empty")).toHaveLength(0);
    expect(
      (await read(fs, "/a/big.bin", 2_000_001)).equals(
        data.subarray(2_000_001),
      ),
    ).toBe(true);
    const rows = await fs.list("/a");
    expect(rows.map(({ name, type, size }) => [name, type, size])).toEqual([
      ["b", "directory", undefined],
      ["big.bin", "file", data.length],
      ["empty", "file", 0],
    ]);
    await fs.rename("/a/empty", "/a/ä 名 file");
    await expect(fs.rename("/a/big.bin", "/a/b")).rejects.toThrow(
      "Could not rename a/big.bin: something with that name is already there",
    );
    const part = await fs.readRange("/a/big.bin", 2_400_000, 200_000);
    expect(Buffer.from(part).equals(data.subarray(2_400_000))).toBe(true);
    await expect(read(fs, "/a/gone")).rejects.toThrow(
      "Could not read a/gone: not found",
    );
    await fs.ping();
    expect(await fs.home()).toBe("/");
    await fs.remove("/a", true);
    expect([...server.media.keys()]).toEqual([""]);
    if (options.encrypt) {
      const after = server.seen.findIndex(
        ({ command }) => command === Command.treeConnect,
      );
      expect(server.seen.slice(after).every(({ sealed }) => sealed)).toBe(true);
    }
  });

  it("shows every share as a folder when none is set", async () => {
    for (const splitShares of [false, true]) {
      const { fs, server } = await open({ splitShares }, { share: "" });
      server.shares.set("photos", new Map([["", null]]));
      expect((await fs.list("/")).map(({ name }) => name)).toEqual([
        "media",
        "photos",
      ]);
      await fs.uploadFrom(Readable.from([Buffer.from("x")]), "/photos/x");
      expect(server.shares.get("photos")!.get("x")!.toString()).toBe("x");
      await expect(fs.remove("/photos", true)).rejects.toThrow(
        /only be changed on the server/,
      );
      await expect(fs.rename("/photos/x", "/media/x")).rejects.toThrow(
        /between shares/,
      );
      fs.close();
      await server.close();
    }
  });

  it("says why a login or share was refused", async () => {
    await expect(open({}, { password: "wrong" })).rejects.toThrow(
      "Could not log in: the login was refused",
    );
    await server!.close();
    await expect(open({}, { share: "nope" })).rejects.toThrow(
      "Could not open the share: the share does not exist",
    );
  });

  it("logs in as a guest without a password", async () => {
    const { fs, server } = await open({ guest: true }, { username: "" });
    server.media.set("a.txt", Buffer.from("hi"));
    expect((await read(fs, "/a.txt")).toString()).toBe("hi");
    expect(server.logins).toEqual([""]);
  });

  it("tries the guest name when no name is refused", async () => {
    await expect(open({}, { username: "", password: "" })).rejects.toThrow(
      /login was refused/,
    );
    expect(server!.logins).toEqual(["", "Guest"]);
    await server!.close();
    const { fs } = await open({ namelessStatus: 0xc000000d }, { username: "" });
    expect(await fs.list("/")).toEqual([]);
  });

  it("deletes a link and not what it points at", async () => {
    const { fs, server } = await open();
    server.media.set("dir", null);
    server.media.set("dir\\link", null);
    server.media.set("dir\\link\\keep", Buffer.from("x"));
    server.options.change = (command, message) => {
      // Marks every folder in a listing as a symlink.
      if (command === Command.queryDirectory && message.length > 200) {
        for (let at = 72; ;) {
          const next = message.readUInt32LE(at);
          if (message.readUInt32LE(at + 56) === 0x10) {
            message.writeUInt32LE(0x410, at + 56);
            message.writeUInt32LE(0xa000000c, at + 64);
          }
          if (!next) break;
          at += next;
        }
      }
      return message;
    };
    // The fake server refuses to delete a folder with something in it, so the
    // attempt itself shows that the folder was not opened.
    await expect(fs.remove("/dir", true)).rejects.toThrow(/not empty/);
    expect(server.media.has("dir\\link\\keep")).toBe(true);
  });

  it("notices a changed negotiation before 3.1.1", async () => {
    await expect(
      open({ dialect: 0x0300, lieAboutNegotiation: true }),
    ).rejects.toThrow(/not signed correctly/);
  });

  it("refuses a dialect it did not offer", async () => {
    await expect(open({ dialect: 0x0202 })).rejects.toThrow(/makes no sense/);
  });

  it("ends when the server goes away or says nothing", async () => {
    const { fs, server } = await open();
    server.drop();
    await expect(fs.ping()).rejects.toThrow(/closed the connection/);
    expect(fs.closed).toBe(true);
    server.options.hijack = () => true;
    await expect(
      SmbConnection.open({
        host: "127.0.0.1",
        port: server.port,
        login: { domain: "", username: "a", password: "b" },
        timeoutMs: 200,
      }),
    ).rejects.toThrow(/took too long/);
  });
});

describe("the share list", () => {
  it("keeps the disk shares", () => {
    expect(
      readShares(
        rpcAnswer(
          2,
          3,
          shareAnswer([
            ["media", 0],
            ["odd", 0],
            ["printer", 1],
            ["IPC$", 0x80000003],
          ]),
        ),
      ),
    ).toEqual(["media", "odd"]);
  });

  it("refuses counts and lengths that do not fit", () => {
    const good = rpcAnswer(2, 3, shareAnswer([["media", 0]]));
    const change = (at: number, value: number) => {
      const bad = Buffer.from(good);
      bad.writeUInt32LE(value, at);
      return () => readShares(bad);
    };
    // The count, the array size, and the length of the first name.
    for (const at of [36, 44, 24 + 24 + 12 + 8]) {
      expect(change(at, 0x7fffffff)).toThrow(/makes no sense/);
    }
    expect(() => readShares(Buffer.alloc(10))).toThrow(/makes no sense/);
  });
});
