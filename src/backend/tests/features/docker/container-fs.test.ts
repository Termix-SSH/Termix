import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { Duplex, PassThrough, Readable } from "node:stream";
import { afterAll, describe, expect, it } from "vitest";
import {
  cleanPath,
  createContainerFs,
  parseListing,
  type ContainerFsOptions,
  type FilesTarget,
} from "../../../features/docker/files/container-fs.js";
import { RemoteStopError } from "../../../features/file-manager/remote-fs/limits.js";
import { readTree } from "../../../features/docker/files/tar.js";
import { tarOf } from "./tar-fixture.js";

/** An ssh2 exec channel as a real stream: stdin in, stdout out. */
class Channel extends Duplex {
  stderr = new EventEmitter();
  input: Buffer[] = [];
  constructor() {
    super({ autoDestroy: false });
  }
  _read() {}
  _write(chunk: Buffer, _encoding: string, done: () => void) {
    this.input.push(Buffer.from(chunk));
    done();
  }
  close() {}
  reply(stdout: Buffer | string = "", code = 0, stderr = "") {
    setImmediate(() => {
      if (stderr) this.stderr.emit("data", Buffer.from(stderr));
      if (stdout.length) this.push(Buffer.from(stdout));
      this.push(null);
      this.emit("exit", code);
      this.emit("close", code);
    });
  }
}

type Reply = (channel: Channel, command: string) => void;

function host(replies: Array<[RegExp, Reply]>) {
  const commands: string[] = [];
  const channels: Channel[] = [];
  const client = {
    exec(command: string, done: (err: undefined, channel: Channel) => void) {
      commands.push(command);
      const channel = new Channel();
      channels.push(channel);
      done(undefined, channel);
      const match = replies.find(([pattern]) => pattern.test(command));
      if (match) match[1](channel, command);
      else channel.reply();
    },
  };
  return { client, commands, channels };
}

const say =
  (stdout: Buffer | string = "", code = 0, stderr = ""): Reply =>
  (channel) =>
    channel.reply(stdout, code, stderr);

const missing = say("", 1, "Error: Could not find the file /x in container c");

const spool = mkdtempSync(path.join(tmpdir(), "container-fs-"));
afterAll(() => rmSync(spool, { recursive: true, force: true }));

function files(
  replies: Array<[RegExp, Reply]>,
  target: FilesTarget = { kind: "container", name: "web" },
  extra: Partial<ContainerFsOptions> = {},
) {
  const fake = host(replies);
  const fs = createContainerFs({
    session: {
      client: fake.client as never,
      cli: { runtime: "docker", path: null, sudo: "none" },
    },
    target,
    helperImage: "busybox:latest",
    alive: () => true,
    touch: () => {},
    canWrite: async () => true,
    spoolDir: async () => spool,
    ...extra,
  });
  return { fs, ...fake };
}

const listing = [
  "//41ed|4096|1700000000|root|root|./etc",
  "//81a4|12|1700000001|app|UNKNOWN|./a|b file",
  "//a1ff|7|1700000002|root|root|./link",
  "//1180|0|1700000002|root|root|./pipe",
  "\0./link\0/etc\0d\0",
].join("\n");

describe("container files", () => {
  it("never goes above the root", () => {
    expect(cleanPath("/../../etc")).toBe("/etc");
    expect(cleanPath("a/./b/..")).toBe("/a");
    expect(cleanPath("")).toBe("/");
    expect(() => cleanPath("/a\0b")).toThrow(RemoteStopError);
  });

  it("reads a shell listing", () => {
    const items = parseListing("/srv", listing)!;
    expect(items.map((i) => [i.name, i.type])).toEqual([
      ["etc", "directory"],
      ["a|b file", "file"],
      ["link", "directory"],
    ]);
    expect(items[1]).toMatchObject({
      size: 12,
      permissions: "-rw-r--r--",
      owner: "app",
      group: "0",
      path: "/srv/a|b file",
    });
    expect(items[2].linkTarget).toBe("/etc");
    expect(parseListing("/", "\0")).toEqual([]);
    expect(parseListing("/", "garbage")).toBeNull();
    expect(parseListing("/", "sh: not found\0")).toBeNull();
  });

  it("lists a running container through exec", async () => {
    const { fs, commands } = files([[/ exec /, say(listing)]]);
    expect(await fs.list("/srv")).toHaveLength(3);
    expect(commands).toHaveLength(1);
    expect(commands[0]).toContain("exec");
  });

  it("copies an image out once when two listings ask together", async () => {
    const archive = tarOf([
      { path: "./", type: "Directory" },
      { path: "./etc/", type: "Directory" },
    ]);
    const { fs, commands } = files([[/ cp /, say(archive)]], {
      kind: "image",
      name: "debian:12",
    });
    const [first, second] = await Promise.all([fs.list("."), fs.list("/")]);
    expect(first.map((i) => i.name)).toEqual(["etc"]);
    expect(second).toEqual(first);
    expect(commands.filter((c) => / cp /.test(c))).toHaveLength(1);
  });

  it("copies the folder out when there is no shell or it is stopped", async () => {
    const archive = tarOf([
      { path: "./", type: "Directory" },
      { path: "./etc/", type: "Directory" },
      { path: "./etc/app.conf", body: "x" },
      { path: "./conf", type: "SymbolicLink", linkpath: "etc" },
    ]);
    const { fs, commands } = files([
      [/ exec /, say("", 1, "container is not running")],
      [/ inspect /, say("false\n")],
      [/ cp /, say(archive)],
    ]);
    const top = await fs.list("/");
    expect(top.map((i) => [i.name, i.type])).toEqual([
      ["etc", "directory"],
      ["conf", "directory"],
    ]);
    const before = commands.filter((c) => c.includes(" cp ")).length;
    expect((await fs.list("/etc")).map((i) => i.name)).toEqual(["app.conf"]);
    // The subfolder came from the archive already read.
    expect(commands.filter((c) => c.includes(" cp ")).length).toBe(before);
  });

  it("reads a volume through a helper that mounts it read only", async () => {
    const { fs, commands } = files(
      [
        [/ run --rm /, say("", 125, "sh: not found")],
        [/ cp /, say(tarOf([{ path: "./data.db", body: "abc" }]))],
      ],
      { kind: "volume", name: "pgdata" },
    );
    expect((await fs.list("/")).map((i) => i.name)).toEqual(["data.db"]);
    const copy = commands.find((c) => c.includes(" cp "))!;
    expect(copy).toContain("volume inspect");
    expect(copy).toContain("create --pull never");
    expect(copy).toContain("pgdata:/termix-volume:ro,nocopy");
    expect(copy).toContain("rm -f -v");
    expect(
      commands.every((c) => !/nocopy['"]? /.test(c) || c.includes("ro,")),
    ).toBe(true);
  });

  it("downloads a file and reports one that is gone", async () => {
    const { fs } = files([
      [/gone/, missing],
      [/ cp /, say(tarOf([{ path: "a.txt", body: "hello" }]))],
    ]);
    const sink = new PassThrough();
    const chunks: Buffer[] = [];
    sink.on("data", (chunk: Buffer) => chunks.push(chunk));
    await fs.downloadTo(sink, "/a.txt", 1);
    expect(Buffer.concat(chunks).toString()).toBe("ello");
    expect(Buffer.from(await fs.readRange("/a.txt", 1, 2)).toString()).toBe(
      "el",
    );
    expect(await fs.size("/a.txt")).toBe(5);
    await expect(fs.size("/gone")).rejects.toThrow("no longer exists");
  });

  it("refuses a hostile archive on download", async () => {
    const { fs } = files([
      [/ cp /, say(tarOf([{ path: "../../etc/passwd", body: "x" }]))],
    ]);
    await expect(fs.readRange("/a", 0, 1)).rejects.toThrow(RemoteStopError);
  });

  it("uploads over a file keeping its owner and mode", async () => {
    let sent = Buffer.alloc(0);
    const { fs, commands } = files([
      [
        / cp - /,
        (channel) =>
          channel.on("finish", () => {
            sent = Buffer.concat(channel.input);
            channel.reply();
          }),
      ],
      [
        /app\.sh/,
        say(tarOf([{ path: "app.sh", body: "old", mode: 0o755, uid: 33 }])),
      ],
    ]);
    await fs.uploadFrom(Readable.from([Buffer.from("new content")]), "/app.sh");
    expect(commands.some((c) => c.includes(" cp - "))).toBe(true);
    const tree = await readTree(Readable.from([sent]));
    expect(tree.get("")!.get("app.sh")).toMatchObject({
      size: 11,
      mode: 0o755,
      uid: 33,
    });
  });

  it.each([true, false])(
    "puts the new file in place of the old one at once (works: %s)",
    async (works) => {
      const { fs, commands } = files([
        [/ inspect /, say("true\n")],
        [
          / cp - /,
          (channel) => channel.on("finish", () => channel.reply()).resume(),
        ],
        [/mv -f/, say("", works ? 0 : 1, works ? "" : "busy")],
        [/ cp /, say(tarOf([{ path: "app.sh", body: "old" }]))],
      ]);
      const upload = fs.uploadFrom(Readable.from(["new"]), "/app.sh");
      if (works) await upload;
      else await expect(upload).rejects.toThrow();
      const moved = commands.find((command) => command.includes("mv -f"))!;
      expect(moved).toMatch(/termix-part.*\/app\.sh/);
      // A part that can't take the place of the file does not stay.
      const removed = commands.filter((command) => command.includes("rm -f"));
      expect(removed).toHaveLength(works ? 0 : 1);
    },
  );

  it("refuses a taken name with overwrite off", async () => {
    const { fs, commands } = files([
      [/ cp /, say(tarOf([{ path: "app.sh", body: "old" }]))],
    ]);
    await expect(
      fs.uploadFrom(Readable.from(["new"]), "/app.sh", false),
    ).rejects.toThrow("already there");
    expect(commands.some((command) => command.includes(" cp - "))).toBe(false);
  });

  it("writes the sudo password before the archive", async () => {
    let sent = "";
    const fake = host([
      [
        / cp - /,
        (channel) =>
          channel.on("finish", () => {
            sent = Buffer.concat(channel.input).toString("latin1");
            channel.reply();
          }),
      ],
      [/ cp /, missing],
    ]);
    const fs = createContainerFs({
      session: {
        client: fake.client as never,
        cli: {
          runtime: "docker",
          path: null,
          sudo: "password",
          sudoPassword: "pw-for-test",
        },
      },
      target: { kind: "container", name: "web" },
      alive: () => true,
      touch: () => {},
      canWrite: async () => true,
      spoolDir: async () => spool,
    });
    await fs.uploadFrom(Readable.from(["x"]), "/new.txt");
    expect(sent.startsWith("pw-for-test\nnew.txt")).toBe(true);
    expect(fake.commands.join()).not.toContain("pw-for-test");
  });

  it("reports why an upload stopped halfway instead of waiting", async () => {
    const { fs } = files([
      [
        / cp - /,
        (channel) => {
          // Takes the header, then never drains again, like a full disk.
          channel._write = () => {};
          channel.reply("", 1, "Error: no space left on device");
        },
      ],
      [/ cp /, missing],
    ]);
    const upload = fs.uploadFrom(
      Readable.from([Buffer.alloc(300_000)]),
      "/big.bin",
    );
    await expect(upload).rejects.toThrow("no space left");
  });

  it("refuses writes without edit access and on images", async () => {
    const denied = files([], undefined, { canWrite: async () => false });
    await expect(denied.fs.remove("/a", false)).rejects.toThrow("edit access");
    await expect(denied.fs.mkdir("/a")).rejects.toThrow("edit access");
    const source = Readable.from(["x"]);
    await expect(denied.fs.uploadFrom(source, "/a")).rejects.toThrow(
      "edit access",
    );
    expect(denied.commands).toEqual([]);

    const image = files([], { kind: "image", name: "nginx:latest" });
    await expect(image.fs.rename("/a", "/b")).rejects.toThrow("read only");
    expect(image.commands).toEqual([]);
  });

  it("deletes and renames in a running container, never the top folder", async () => {
    const { fs, commands } = files([
      [/ inspect /, say("true\n")],
      [/mv /, say("", 17)],
    ]);
    await expect(fs.remove("/", true)).rejects.toThrow("top folder");
    await expect(fs.remove("/a/../..", true)).rejects.toThrow("top folder");
    await fs.remove("/it's $(here)", false);
    const rm = commands.find((c) => c.includes("rm -rf"))!;
    expect(rm).toContain("exec");
    await expect(fs.rename("/a", "/b")).rejects.toThrow("already there");
  });

  it("needs a running container to delete", async () => {
    const { fs } = files([[/ inspect /, say("false\n")]]);
    await expect(fs.remove("/a", false)).rejects.toThrow("Start the container");
  });

  it("stops once the Docker session is gone", async () => {
    const { fs, commands } = files([], undefined, { alive: () => false });
    expect(fs.closed).toBe(true);
    await expect(fs.list("/")).rejects.toThrow("session has ended");
    expect(commands).toEqual([]);
  });
});
