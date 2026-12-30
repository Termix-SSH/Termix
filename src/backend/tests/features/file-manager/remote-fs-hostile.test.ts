import http from "node:http";
import net, { type AddressInfo, type Socket } from "node:net";
import { PassThrough, type Writable } from "node:stream";
import type { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEADLINES,
  openRemote,
} from "../../../features/file-manager/remote-fs/remote.js";
import type { RemoteFs } from "../../../features/file-manager/remote-fs/types.js";
import {
  Command,
  HEADER,
} from "../../../features/file-manager/remote-fs/smb/wire.js";
import {
  directoryAnswer,
  directoryRows,
  SmbServer,
  type SmbServerOptions,
} from "./smb-server.js";

/**
 * Servers that try to fill the memory or never finish. Each must end in a
 * clear error, with the memory it could use bounded by its worker.
 */

const state = vi.hoisted(() => ({ worker: null as unknown }));
vi.mock(
  "../../../features/file-manager/remote-fs/start-worker.js",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    startRemoteWorker: () => (state.worker = startBundledWorker()),
  }),
);
const { startBundledWorker } = await import("./remote-worker.js");

const TOO_MUCH = /has more in it than Termix can show/;
const NO_SENSE = /makes no sense/;
const TOO_LONG = /took too long/;
const MB = 1024 * 1024;

const usual = { ...DEADLINES };
const cleanup: Array<() => unknown> = [];
let peakHeap = 0;
let peakGrowth = 0;
let timer: NodeJS.Timeout;

beforeEach(() => {
  peakHeap = 0;
  peakGrowth = 0;
  state.worker = null;
  const start = process.memoryUsage().rss;
  timer = setInterval(() => {
    peakGrowth = Math.max(peakGrowth, process.memoryUsage().rss - start);
    (state.worker as Worker | null)
      ?.getHeapStatistics()
      .then((stats) => (peakHeap = Math.max(peakHeap, stats.used_heap_size)))
      .catch(() => {});
  }, 25);
});

afterEach(async () => {
  clearInterval(timer);
  Object.assign(DEADLINES, usual);
  for (const done of cleanup.splice(0).reverse()) await done();
  // The caps in start-worker.ts and worker.ts, plus this process itself.
  expect(peakHeap).toBeLessThan(230 * MB);
  expect(peakGrowth).toBeLessThan(600 * MB);
});

async function listen(server: net.Server | http.Server): Promise<number> {
  const sockets = new Set<Socket>();
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

async function connect(
  protocol: string,
  settings: Record<string, unknown>,
): Promise<RemoteFs> {
  const fs = await openRemote(
    protocol,
    { host: "127.0.0.1", username: "box", password: "secret" },
    settings,
  );
  cleanup.push(() => fs.close());
  return fs;
}

/** Writes the same thing until the other side is gone. */
function flood(out: Writable, piece: string | Buffer): void {
  let over = false;
  const end = () => {
    over = true;
  };
  out.on("close", end);
  out.on("error", end);
  const more = () => {
    // A few at a time, so a missed close can never spin here.
    for (let i = 0; i < 16 && !over && !out.destroyed; i++) {
      if (!out.write(piece)) return;
    }
    if (!over && !out.destroyed) setImmediate(more);
  };
  out.on("drain", more);
  more();
}

/** Sends one byte now and then, so the line never looks dead. */
function drip(out: Writable, byte = " "): void {
  const every = setInterval(() => {
    if (!out.destroyed) out.write(byte);
  }, 20);
  cleanup.push(() => clearInterval(every));
}

describe("a hostile FTP server", () => {
  /** Speaks enough FTP to log in. onData gets the data connection of LIST. */
  async function ftp(
    onData: (socket: Socket, control: Socket) => void,
    answers: Record<string, (control: Socket) => void> = {},
  ): Promise<Record<string, unknown>> {
    const port = await listen(
      net.createServer((control) => {
        let data: net.Server;
        let waiting: Promise<Socket>;
        control.write("220 hi\r\n");
        let rest = "";
        control.on("data", async (chunk) => {
          rest += chunk;
          const lines = rest.split("\r\n");
          rest = lines.pop()!;
          for (const line of lines) {
            const command = line.split(" ")[0].toUpperCase();
            if (answers[command]) answers[command](control);
            else if (command === "PASS") control.write("230 in\r\n");
            else if (command === "USER") control.write("331 password\r\n");
            else if (command === "PWD") control.write('257 "/"\r\n');
            else if (command === "FEAT") control.write("211 none\r\n");
            else if (command === "EPSV" || command === "PASV") {
              data = net.createServer();
              waiting = new Promise((go) => data.once("connection", go));
              const at = await listen(data);
              control.write(
                command === "EPSV"
                  ? `229 ok (|||${at}|)\r\n`
                  : `227 ok (127,0,0,1,${at >> 8},${at & 255})\r\n`,
              );
            } else if (/^(LIST|MLSD|RETR)$/.test(command)) {
              control.write("150 here\r\n");
              onData(await waiting, control);
            } else control.write("200 ok\r\n");
          }
        });
      }),
    );
    return { port, secure: "none", allowSelfSigned: false };
  }

  it("is stopped when a listing never ends", async () => {
    const row = "-rw-r--r-- 1 a a 5 Jan 01 2024 some-file.txt\r\n".repeat(1000);
    const fs = await connect("ftp", await ftp((data) => flood(data, row)));
    await expect(fs.list("/")).rejects.toThrow(TOO_MUCH);
  });

  it("is stopped when a listing has too many small rows", async () => {
    const row = "-rw-r--r-- 1 a a 5 Jan 01 2024 f\r\n".repeat(100_001);
    const fs = await connect(
      "ftp",
      await ftp((data, control) => {
        data.end(row);
        data.on("close", () => control.write("226 done\r\n"));
      }),
    );
    await expect(fs.list("/")).rejects.toThrow(TOO_MUCH);
  });

  it("is stopped when an answer has no end", async () => {
    const settings = await ftp(() => {}, {
      SIZE: (control) => flood(control, "213-more\r\n".repeat(1000)),
    });
    const fs = await connect("ftp", settings);
    await expect(fs.size("/a")).rejects.toThrow();
    // That connection is gone, and the next call makes a new one.
    expect(await fs.home()).toBe("/");
  });

  it("is stopped when it only drips", async () => {
    DEADLINES.list = 700;
    const fs = await connect("ftp", await ftp((data) => drip(data)));
    await expect(fs.list("/")).rejects.toThrow(TOO_LONG);
    DEADLINES.open = 700;
    await expect(
      connect("ftp", await ftp(() => {}, { USER: (c) => drip(c) })),
    ).rejects.toThrow(TOO_LONG);
  });

  it("may not send data from another machine", async () => {
    const settings = await ftp(() => {}, {
      EPSV: (control) => control.write("500 no\r\n"),
      PASV: (control) => control.write("227 ok (10,1,2,3,10,10)\r\n"),
    });
    const fs = await connect("ftp", settings);
    await expect(fs.list("/")).rejects.toThrow();
  });
});

describe("a hostile WebDAV server", () => {
  const FIRST =
    '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/</d:href></d:response>';

  /** The first PROPFIND opens the session, everything later is hostile. */
  async function dav(
    hostile: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  ): Promise<RemoteFs> {
    let first = true;
    const port = await listen(
      http.createServer((req, res) => {
        req.resume();
        if (!first) return hostile(req, res);
        first = false;
        res.writeHead(207).end(`${FIRST}</d:multistatus>`);
      }),
    );
    return connect("webdav", {
      port,
      https: false,
      basePath: "",
      allowSelfSigned: false,
    });
  }

  it("is stopped when a listing never ends", async () => {
    const row = `<d:response><d:href>/some-file.txt</d:href></d:response>`;
    const fs = await dav((_req, res) => {
      res.writeHead(207);
      flood(res, row.repeat(1000));
    });
    await expect(fs.list("/")).rejects.toThrow(TOO_MUCH);
    await expect(fs.list("/")).rejects.toThrow(TOO_MUCH);
  });

  it("is stopped when a tag or a name never ends", async () => {
    for (const start of ["<d:response ", "<d:response><d:href>"]) {
      const fs = await dav((_req, res) => {
        res.writeHead(207);
        res.write(start);
        flood(res, "a".repeat(8192));
      });
      await expect(fs.list("/")).rejects.toThrow(NO_SENSE);
    }
  });

  it("is not believed about sizes, and its error text is not kept", async () => {
    let status = 207;
    const fs = await dav((_req, res) => {
      res.writeHead(status, { "content-length": "999999999999" });
      if (status !== 207) return flood(res, "x".repeat(8192));
      res.write(
        "<response><href>/a</href><getcontentlength>99999999999999999999</getcontentlength></response>",
      );
      flood(res, "<a>".repeat(3000));
    });
    await expect(fs.size("/a")).rejects.toThrow(TOO_MUCH);
    status = 500;
    await expect(fs.list("/")).rejects.toThrow("Could not read /: HTTP 500");
    await expect(fs.mkdir("/a")).rejects.toThrow(/HTTP 500/);
  });

  it("is stopped when it only drips", async () => {
    DEADLINES.list = 700;
    const fs = await dav((_req, res) => {
      res.writeHead(207);
      drip(res);
    });
    await expect(fs.list("/")).rejects.toThrow(TOO_LONG);
    expect(fs.closed).toBe(true);
  });
});

describe("a hostile SMB server", () => {
  async function smb(options: SmbServerOptions = {}) {
    const server = await new SmbServer(options).listen();
    cleanup.push(() => server.close());
    server.media.set("a.txt", Buffer.from("hello"));
    const fs = await connect("smb", {
      port: server.port,
      share: "media",
      domain: "WORKGROUP",
    });
    return { fs, server };
  }

  it("is stopped when a listing never ends", async () => {
    const { fs, server } = await smb();
    const rows = directoryAnswer(
      directoryRows(
        Array.from({ length: 500 }, (_, i) => ({ name: `file-${i}` })),
      ),
    );
    server.options.change = (command, message) => {
      if (command !== Command.queryDirectory) return message;
      const header = Buffer.from(message.subarray(0, HEADER));
      header.writeUInt32LE(0, 8);
      return Buffer.concat([header, rows]);
    };
    await expect(fs.list("/")).rejects.toThrow(TOO_MUCH);
  });

  it("is stopped at lengths that are too big", async () => {
    for (const field of [
      // The offset and the length of a listing, then a row in it.
      { at: HEADER + 2, value: 0xffffffff },
      { at: HEADER + 4, value: 0x7fffffff },
      { at: HEADER + 8, value: 0x7fffffff },
      { at: HEADER + 8 + 60, value: 0xfffffffe },
      // Rows that sit on top of each other.
      { at: HEADER + 8, value: 1 },
      // The next answer in the same frame.
      { at: 20, value: 0x7fffffff },
    ]) {
      const { fs } = await smb({
        change: (command, message) => {
          if (command === Command.queryDirectory) {
            message.writeUInt32LE(field.value, field.at);
          }
          return message;
        },
      });
      await expect(fs.list("/")).rejects.toThrow(NO_SENSE);
    }
  });

  it("is stopped at a frame that is too big", async () => {
    for (const length of [0xffffffff, 2 * MB, 10]) {
      const { fs } = await smb({
        hijack: (command, socket) => {
          if (command !== Command.echo) return false;
          const header = Buffer.alloc(4);
          header.writeUInt32BE(length);
          socket.write(header);
          flood(socket, Buffer.alloc(65536));
          return true;
        },
      });
      await expect(fs.ping()).rejects.toThrow(NO_SENSE);
      await vi.waitFor(() => expect(fs.closed).toBe(true), { timeout: 3000 });
    }
  });

  it("is stopped when a read gives more than was asked", async () => {
    const { fs } = await smb({
      change: (command, message) => {
        if (command === Command.read) message.writeUInt32LE(500, HEADER + 4);
        return message;
      },
    });
    await expect(
      fs.downloadTo(new PassThrough().resume(), "/a.txt", 0),
    ).rejects.toThrow(NO_SENSE);
  });

  it("is stopped when an answer is not signed or sealed right", async () => {
    for (const options of [
      { wrongSignature: () => true },
      { wrongSignature: (command: number) => command === Command.echo },
      {
        cipher: 2,
        encrypt: true,
        wrongSignature: (command: number) => command === Command.echo,
      },
      {
        // The signed flag taken away.
        change: (command: number, message: Buffer) => {
          if (command === Command.echo) message.writeUInt32LE(1, 16);
          return message;
        },
      },
    ]) {
      await expect(
        (async () => (await smb(options)).fs.ping())(),
      ).rejects.toThrow(/was not signed correctly/);
    }
  });

  it("is stopped when it only drips", async () => {
    DEADLINES.ping = 700;
    const { fs } = await smb({
      hijack: (command, socket) => {
        if (command !== Command.echo) return false;
        socket.write(Buffer.from([0, 0, 16, 0]));
        drip(socket);
        return true;
      },
    });
    await expect(fs.ping()).rejects.toThrow(TOO_LONG);
  });
});
