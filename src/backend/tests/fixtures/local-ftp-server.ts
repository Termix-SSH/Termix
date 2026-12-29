/** A real FTP server over a temp folder, with what the file manager sends. */

import { createReadStream, createWriteStream, type Stats } from "node:fs";
import { mkdir, readdir, rename, rmdir, stat, unlink } from "node:fs/promises";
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
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

function listLine(name: string, stats: Stats): string {
  const at = stats.mtime;
  const kind = stats.isDirectory() ? "drwxr-xr-x" : "-rw-r--r--";
  const date = `${MONTHS[at.getMonth()]} ${at.getDate()} ${at.getFullYear()}`;
  return `${kind} 1 box box ${stats.size} ${date} ${name}\r\n`;
}

function session(plain: net.Socket, options: FtpServerOptions) {
  const open = new Set<net.Socket | net.Server>([plain]);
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
    SIZE: async (path) => reply(`213 ${(await stat(real(path))).size}`),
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
        (await readdir(dir)).map(async (name) =>
          listLine(name, await stat(join(dir, name))),
        ),
      );
      await transfer(async (socket) => void socket.end(lines.join("")));
    },
    RETR: async (path) => {
      const source = createReadStream(real(path), { start: offset });
      offset = 0;
      await transfer((socket) => pipeline(source, socket));
    },
    STOR: async (path) => {
      const target = createWriteStream(real(path), {
        start: offset,
        flags: offset ? "r+" : "w",
      });
      offset = 0;
      await transfer((socket) => pipeline(socket, target));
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
    } catch {
      reply("550 failed");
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
  const sessions: (() => void)[] = [];
  const server = net.createServer((socket) => {
    sessions.push(session(socket, options));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      for (const end of sessions) end();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
