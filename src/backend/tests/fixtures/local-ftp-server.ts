/** A real FTP server over a temp folder, with what the file manager sends. */

import { createReadStream, createWriteStream, type Stats } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readlink,
  rename,
  rmdir,
  stat,
  truncate,
  unlink,
} from "node:fs/promises";
import net, { type AddressInfo } from "node:net";
import { join, posix } from "node:path";
import { pipeline } from "node:stream/promises";
import { TLSSocket } from "node:tls";

interface FtpServerOptions {
  /** The folder clients see as "/". */
  root: string;
  /** Left out, every login is let in. */
  login?: { username: string; password: string };
  /** Offers AUTH TLS. */
  tls?: { key: string; cert: string };
  faults?: FtpFaults;
}

interface FtpFaults {
  /** Connections let in at once. */
  connections?: number;
  /** Bytes one upload may write before the disk is full. */
  room?: number;
  /** Bytes of an upload the server loses without saying so. */
  loses?: number;
  /** Bytes a file seems longer than it is. */
  lies?: number;
  /** Refuses to rename over a file, like Windows servers. */
  neverReplaces?: boolean;
  noSize?: boolean;
  /** New files are refused, old ones may be written. */
  noNewFiles?: boolean;
  /** Runs when an upload starts. */
  onStore?: (path: string) => void;
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

function modeText(stats: Stats): string {
  const bits = [..."rwxrwxrwx"].map((letter, i) =>
    stats.mode & (0o400 >> i) ? letter : "-",
  );
  const kind = stats.isDirectory() ? "d" : stats.isSymbolicLink() ? "l" : "-";
  return kind + bits.join("");
}

function listLine(name: string, stats: Stats): string {
  const at = stats.mtime;
  const kind = modeText(stats);
  const date = `${MONTHS[at.getMonth()]} ${at.getDate()} ${at.getFullYear()}`;
  return `${kind} 1 box box ${stats.size} ${date} ${name}\r\n`;
}

function session(plain: net.Socket, options: FtpServerOptions) {
  const open = new Set<net.Socket | net.Server>([plain]);
  const faults = options.faults ?? {};
  let control: net.Socket = plain;
  let cwd = "/";
  let user = "";
  let loggedIn = false;
  let offset = 0;
  let renameFrom = "";
  let protect = false;
  let data: Promise<net.Socket> | undefined;

  const reply = (line: string) => control.write(`${line}\r\n`);
  const virtual = (path: string) => posix.resolve(cwd, path || ".");
  const real = (path: string) => join(options.root, virtual(path));
  const secure = (socket: net.Socket) => {
    const wrapped = new TLSSocket(socket, { isServer: true, ...options.tls });
    wrapped.on("error", () => wrapped.destroy());
    return wrapped;
  };

  async function listen(): Promise<number> {
    const server = net.createServer();
    open.add(server);
    data = new Promise((resolve) => {
      server.once("connection", (socket) => {
        server.close();
        socket.on("error", () => socket.destroy());
        const used = protect ? secure(socket) : socket;
        open.add(used);
        resolve(used);
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return (server.address() as AddressInfo).port;
  }

  async function transfer(move: (socket: net.Socket) => Promise<void>) {
    if (!data) return reply("425 use passive mode first");
    reply("150 opening");
    const socket = await data;
    data = undefined;
    await move(socket);
    reply("226 done");
  }

  const commands: Record<string, (arg: string) => unknown> = {
    AUTH: () => {
      if (!options.tls) return reply("502 no TLS");
      reply("234 go ahead");
      plain.removeListener("data", receive);
      control = secure(plain);
      control.on("data", receive);
    },
    USER: (name) => {
      user = name;
      reply("331 password please");
    },
    PASS: (password) => {
      const wanted = options.login;
      loggedIn =
        !wanted || (wanted.username === user && wanted.password === password);
      reply(loggedIn ? "230 welcome" : "530 login incorrect");
    },
    PBSZ: () => reply("200 ok"),
    PROT: (level) => {
      protect = level === "P";
      reply("200 ok");
    },
    TYPE: () => reply("200 ok"),
    STRU: () => reply("200 ok"),
    OPTS: () => reply("200 ok"),
    FEAT: () => reply("211 no features"),
    QUIT: () => control.end("221 bye\r\n"),
    PWD: () => reply(`257 "${cwd}" is the current directory`),
    CWD: async (path) => {
      if (!(await stat(real(path))).isDirectory()) throw new Error("not a dir");
      cwd = virtual(path);
      reply("250 ok");
    },
    CDUP: () => commands.CWD(".."),
    EPSV: async () => reply(`229 passive (|||${await listen()}|)`),
    SIZE: async (path) => {
      if (faults.noSize) return reply("502 not implemented");
      const { size } = await stat(real(path));
      reply(`213 ${size + (faults.lies ?? 0)}`);
    },
    SITE: async (arg) => {
      const [, mode, path] = /^CHMOD (\d+) (.+)$/.exec(arg) ?? [];
      if (!mode) return reply("501 what");
      await chmod(real(path), parseInt(mode, 8));
      reply("200 ok");
    },
    MKD: async (path) => {
      await mkdir(real(path));
      reply(`257 "${virtual(path)}" made`);
    },
    RMD: async (path) => {
      await rmdir(real(path));
      reply("250 removed");
    },
    DELE: async (path) => {
      await unlink(real(path));
      reply("250 removed");
    },
    RNFR: (path) => {
      renameFrom = real(path);
      reply("350 name it");
    },
    RNTO: async (path) => {
      const taken = await lstat(real(path)).catch(() => null);
      if (taken && faults.neverReplaces) return reply("550 file exists");
      await rename(renameFrom, real(path));
      reply("250 renamed");
    },
    REST: (value) => {
      offset = Number(value) || 0;
      reply(`350 restarting at ${offset}`);
    },
    LIST: async (arg) => {
      const dir = real(arg.replace(/^-a ?/, ""));
      const lines = await Promise.all(
        (await readdir(dir)).map(async (name) => {
          const stats = await lstat(join(dir, name));
          const target = stats.isSymbolicLink()
            ? ` -> ${await readlink(join(dir, name))}`
            : "";
          return listLine(name + target, stats);
        }),
      );
      await transfer(async (socket) => void socket.end(lines.join("")));
    },
    RETR: async (path) => {
      const source = createReadStream(real(path), { start: offset });
      offset = 0;
      await transfer((socket) => pipeline(source, socket));
    },
    STOR: async (path) => {
      if (faults.noNewFiles) await stat(real(path));
      const target = createWriteStream(real(path), {
        start: offset,
        flags: offset ? "r+" : "w",
      });
      offset = 0;
      faults.onStore?.(virtual(path));
      let full = false;
      await transfer(async (socket) => {
        let bytes = 0;
        const limited = async function* (source: AsyncIterable<Buffer>) {
          for await (const chunk of source) {
            bytes += chunk.length;
            if (!full && bytes <= (faults.room ?? Infinity)) yield chunk;
            else full = true;
          }
        };
        await pipeline(socket, limited, target);
        if (full) throw Object.assign(new Error("full"), { code: 552 });
      });
      if (faults.loses) {
        const { size } = await stat(real(path));
        await truncate(real(path), size - faults.loses);
      }
    },
  };

  let buffer = "";
  let queue = Promise.resolve();

  async function run(line: string) {
    const space = line.indexOf(" ");
    const name = (space < 0 ? line : line.slice(0, space)).toUpperCase();
    const arg = space < 0 ? "" : line.slice(space + 1);
    const command = commands[name];
    if (!command) return reply("502 not implemented");
    const early = ["AUTH", "USER", "PASS", "FEAT", "OPTS", "QUIT"];
    if (!loggedIn && !early.includes(name)) return reply("530 log in first");
    try {
      await command(arg);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      reply(code === 552 ? "552 disk full" : "550 failed");
    }
  }

  function receive(chunk: Buffer) {
    buffer += chunk.toString();
    const lines = buffer.split("\r\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) queue = queue.then(() => void run(line));
  }

  plain.on("error", () => plain.destroy());
  plain.on("data", receive);
  reply("220 ready");

  return () => {
    for (const item of open) {
      if (item instanceof net.Server) item.close();
      else item.destroy();
    }
  };
}

export async function startFtpServer(options: FtpServerOptions) {
  const sessions = new Set<() => void>();
  const server = net.createServer((socket) => {
    if (sessions.size >= (options.faults?.connections ?? Infinity)) {
      return socket.resume().end("421 too many connections\r\n");
    }
    const end = session(socket, options);
    sessions.add(end);
    socket.on("close", () => sessions.delete(end));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    /** Cuts every connection, as a lost network would. */
    drop: () => {
      for (const end of sessions) end();
    },
    close: async () => {
      for (const end of sessions) end();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
