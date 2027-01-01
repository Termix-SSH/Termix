/**
 * A real SSH server for tests, in process on 127.0.0.1. Any login works.
 * SFTP serves the local file system and exec runs the command in a local sh,
 * so tests point it at a temp folder and use absolute paths inside it.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import net, { type AddressInfo } from "node:net";
import path from "node:path";
import type { Duplex } from "node:stream";
import { Client, Server, utils, type Connection, type SFTPWrapper } from "ssh2";

const { STATUS_CODE, OPEN_MODE } = utils.sftp;

/** SFTP open flags as fs flags; ssh2's flagsToString misses some mixes. */
function fsFlags(flags: number): number {
  const c = fs.constants;
  const read = (flags & OPEN_MODE.READ) !== 0;
  const write = (flags & OPEN_MODE.WRITE) !== 0;
  let out = read && write ? c.O_RDWR : write ? c.O_WRONLY : c.O_RDONLY;
  if (flags & OPEN_MODE.APPEND) out |= c.O_APPEND;
  if (flags & OPEN_MODE.CREAT) out |= c.O_CREAT;
  if (flags & OPEN_MODE.TRUNC) out |= c.O_TRUNC;
  if (flags & OPEN_MODE.EXCL) out |= c.O_EXCL;
  return out;
}

export interface LocalSshServer {
  port: number;
  /** Every exec command, in order. */
  commands: string[];
  /** Commands that answer this way instead of running. */
  stub: Map<RegExp, { stdout?: string; stderr?: string; code?: number }>;
  /** Things to go wrong. Change them while the server runs. */
  faults: SshFaults;
  /** A channel to the agent the last client forwarded, like a program there gets. */
  openAgent: () => Promise<Duplex>;
  /** How many clients are signed in. */
  connections: () => number;
  /** Cuts every connection but the first ones, like a link that drops. */
  drop: (keep?: number) => number;
  close: () => Promise<void>;
}

interface SshFaults {
  /** SFTP writes fail once this many bytes were written, like a full disk. */
  room?: number;
  /** Called before every SFTP write. */
  onWrite?: (path: string) => void;
  /** Fails a rename to a path this returns true for. */
  refuseRename?: (to: string) => boolean;
  /** Renames over what is there, as some servers do. */
  renameReplaces?: boolean;
  /** New logins get no SFTP. */
  noSftp?: boolean;
  /** Exec answers like a login that may only use SFTP. */
  noShell?: boolean;
  /** Connections through this host fail, or get no answer. */
  forward?: "refuse" | "silent";
  /** Open sessions one connection may have, like MaxSessions in sshd. */
  maxSessions?: number;
  /** Shell put in front of every command. */
  prefix?: string;
}

let hostKey: string | Buffer | null = null;

const NO_ATTRS = { mode: 0, uid: 0, gid: 0, size: 0, atime: 0, mtime: 0 };

function attrsOf(stat: fs.Stats) {
  return {
    mode: stat.mode,
    uid: stat.uid,
    gid: stat.gid,
    size: stat.size,
    atime: Math.floor(stat.atimeMs / 1000),
    mtime: Math.floor(stat.mtimeMs / 1000),
  };
}

function longname(name: string, stat: fs.Stats): string {
  const type = stat.isDirectory() ? "d" : stat.isSymbolicLink() ? "l" : "-";
  const bits = ["r", "w", "x"];
  let perms = "";
  for (let i = 8; i >= 0; i--) {
    perms += stat.mode & (1 << i) ? bits[(8 - i) % 3] : "-";
  }
  return `${type}${perms} 1 tester tester ${stat.size} Jan  1 00:00 ${name}`;
}

function statusFor(error: unknown): number {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOENT") return STATUS_CODE.NO_SUCH_FILE;
  if (code === "EACCES" || code === "EPERM") {
    return STATUS_CODE.PERMISSION_DENIED;
  }
  return STATUS_CODE.FAILURE;
}

/** Termix's temp files under /tmp go to this host's own folder instead. */
function privatePath(p: string, tmp?: string): string {
  return tmp && p.startsWith("/tmp/termix-") ? tmp + p.slice(4) : p;
}

function serveSftp(
  sftp: SFTPWrapper,
  home: string,
  faults: SshFaults,
  tmp?: string,
): void {
  const handles = new Map<
    number,
    { fd?: number; dir?: string; sent?: boolean; path?: string }
  >();
  let next = 1;
  const handleBuffer = (value: {
    fd?: number;
    dir?: string;
    path?: string;
  }) => {
    const id = next++;
    handles.set(id, value);
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32BE(id);
    return buffer;
  };
  const lookup = (handle: Buffer) =>
    handle.length === 4 ? handles.get(handle.readUInt32BE()) : undefined;
  const full = (p: string) => path.resolve(home, privatePath(p || ".", tmp));
  const attempt = (reqid: number, work: () => void) => {
    try {
      work();
    } catch (error) {
      sftp.status(reqid, statusFor(error), String(error));
    }
  };
  const ok = (reqid: number) => sftp.status(reqid, STATUS_CODE.OK);

  sftp.on("REALPATH", (reqid, p) =>
    attempt(reqid, () => {
      const asked = full(p);
      const isLink = fs
        .lstatSync(asked, { throwIfNoEntry: false })
        ?.isSymbolicLink();
      const resolved = isLink ? fs.realpathSync(asked) : asked;
      sftp.name(reqid, [
        { filename: resolved, longname: resolved, attrs: NO_ATTRS },
      ]);
    }),
  );
  sftp.on("STAT", (reqid, p) =>
    attempt(reqid, () => sftp.attrs(reqid, attrsOf(fs.statSync(full(p))))),
  );
  sftp.on("LSTAT", (reqid, p) =>
    attempt(reqid, () => sftp.attrs(reqid, attrsOf(fs.lstatSync(full(p))))),
  );
  sftp.on("FSTAT", (reqid, handle) =>
    attempt(reqid, () => {
      const open = lookup(handle);
      if (open?.fd === undefined) throw new Error("bad handle");
      sftp.attrs(reqid, attrsOf(fs.fstatSync(open.fd)));
    }),
  );
  sftp.on("OPEN", (reqid, filename, flags, attrs) =>
    attempt(reqid, () => {
      const fd = fs.openSync(
        full(filename),
        fsFlags(flags),
        attrs?.mode ?? 0o644,
      );
      sftp.handle(reqid, handleBuffer({ fd, path: full(filename) }));
    }),
  );
  sftp.on("READ", (reqid, handle, offset, length) =>
    attempt(reqid, () => {
      const open = lookup(handle);
      if (open?.fd === undefined) throw new Error("bad handle");
      const buffer = Buffer.alloc(length);
      const read = fs.readSync(open.fd, buffer, 0, length, offset);
      if (read === 0) sftp.status(reqid, STATUS_CODE.EOF);
      else sftp.data(reqid, buffer.subarray(0, read));
    }),
  );
  sftp.on("WRITE", (reqid, handle, offset, data) =>
    attempt(reqid, () => {
      const open = lookup(handle);
      if (open?.fd === undefined) throw new Error("bad handle");
      faults.onWrite?.(open.path ?? "");
      if (faults.room !== undefined) {
        if (faults.room < data.length) throw new Error("No space left");
        faults.room -= data.length;
      }
      fs.writeSync(open.fd, data, 0, data.length, offset);
      ok(reqid);
    }),
  );
  sftp.on("CLOSE", (reqid, handle) =>
    attempt(reqid, () => {
      const open = lookup(handle);
      if (!open) throw new Error("bad handle");
      if (open.fd !== undefined) fs.closeSync(open.fd);
      handles.delete(handle.readUInt32BE());
      ok(reqid);
    }),
  );
  sftp.on("OPENDIR", (reqid, p) =>
    attempt(reqid, () => {
      const dir = full(p);
      if (!fs.statSync(dir).isDirectory()) throw new Error("not a directory");
      sftp.handle(reqid, handleBuffer({ dir }));
    }),
  );
  sftp.on("READDIR", (reqid, handle) =>
    attempt(reqid, () => {
      const open = lookup(handle);
      if (!open?.dir) throw new Error("bad handle");
      if (open.sent) return sftp.status(reqid, STATUS_CODE.EOF);
      open.sent = true;
      const names = fs.readdirSync(open.dir).map((filename) => {
        const stat = fs.lstatSync(path.join(open.dir!, filename));
        return {
          filename,
          longname: longname(filename, stat),
          attrs: attrsOf(stat),
        };
      });
      if (names.length === 0) return sftp.status(reqid, STATUS_CODE.EOF);
      sftp.name(reqid, names);
    }),
  );
  sftp.on("MKDIR", (reqid, p) =>
    attempt(reqid, () => {
      fs.mkdirSync(full(p));
      ok(reqid);
    }),
  );
  sftp.on("RMDIR", (reqid, p) =>
    attempt(reqid, () => {
      fs.rmdirSync(full(p));
      ok(reqid);
    }),
  );
  sftp.on("REMOVE", (reqid, p) =>
    attempt(reqid, () => {
      fs.unlinkSync(full(p));
      ok(reqid);
    }),
  );
  sftp.on("RENAME", (reqid, from, to) =>
    attempt(reqid, () => {
      if (faults.refuseRename?.(full(to))) throw new Error("refused");
      if (!faults.renameReplaces && fs.existsSync(full(to)))
        throw new Error("target exists");
      fs.renameSync(full(from), full(to));
      ok(reqid);
    }),
  );
  sftp.on("SETSTAT", (reqid, p, attrs) =>
    attempt(reqid, () => {
      if (attrs.mode !== undefined) fs.chmodSync(full(p), attrs.mode);
      if (attrs.mtime !== undefined)
        fs.utimesSync(full(p), Number(attrs.atime), Number(attrs.mtime));
      ok(reqid);
    }),
  );
  sftp.on("FSETSTAT", (reqid, handle, attrs) =>
    attempt(reqid, () => {
      const open = lookup(handle);
      if (open?.fd !== undefined && attrs.mode !== undefined) {
        fs.fchmodSync(open.fd, attrs.mode);
      }
      ok(reqid);
    }),
  );
  sftp.on("READLINK", (reqid, p) =>
    attempt(reqid, () => {
      const target = fs.readlinkSync(full(p));
      sftp.name(reqid, [
        { filename: target, longname: target, attrs: NO_ATTRS },
      ]);
    }),
  );
  sftp.on("SYMLINK", (reqid, linkPath, targetPath) =>
    attempt(reqid, () => {
      fs.symlinkSync(targetPath, full(linkPath));
      ok(reqid);
    }),
  );
}

/**
 * Starts the server. home is where relative SFTP paths and exec start. Two
 * servers on one machine share /tmp, so each can get its own folder for it.
 * With a password, only that password signs in. With a code, the server
 * asks for it after that and takes nothing else.
 */
export async function startLocalSshServer(
  home: string,
  options: {
    privateTmp?: string;
    password?: string;
    code?: string;
    /** The port to listen on, to come back where a closed server was. */
    port?: number;
  } = {},
): Promise<LocalSshServer> {
  const tmp = options.privateTmp;
  hostKey ??= utils.generateKeyPairSync("ed25519").private;
  const commands: string[] = [];
  const stub: LocalSshServer["stub"] = new Map();
  const faults: SshFaults = {};
  const clients = new Set<{ end: () => void }>();
  let forwarding: Connection | null = null;

  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    clients.add(client);
    client.on("close", () => clients.delete(client));
    client.on("error", () => {});
    client.on("authentication", (auth) => {
      const { password: wanted, code } = options;
      if (code !== undefined) {
        if (auth.method !== "keyboard-interactive") {
          return auth.reject(["keyboard-interactive"]);
        }
        auth.prompt([{ prompt: "Verification code: ", echo: false }], (got) =>
          got?.[0] === code ? auth.accept() : auth.reject(),
        );
        return;
      }
      if (wanted === undefined) return auth.accept();
      if (auth.method === "password" && auth.password === wanted) {
        return auth.accept();
      }
      auth.reject(["password"]);
    });
    const listeners = new Map<string, net.Server>();
    client.on("close", () => {
      for (const listener of listeners.values()) listener.close();
    });
    client.on("ready", () => {
      // Without it every SFTP reply waits on a delayed ACK, 40 ms or more.
      (client as unknown as { setNoDelay(on: boolean): void }).setNoDelay(true);
      client.on("tcpip", (accept, reject, info) => {
        if (faults.forward === "silent") return;
        if (faults.forward === "refuse") return void reject?.();
        const socket = net.connect(info.destPort, info.destIP);
        socket.once("error", () => reject?.());
        socket.once("connect", () => {
          const channel = accept();
          channel.on("error", () => {});
          channel.on("close", () => socket.destroy());
          socket.on("close", () => channel.end());
          channel.pipe(socket).pipe(channel);
        });
      });
      client.on("request", (accept, reject, name, info) => {
        const { bindAddr, bindPort } = info as {
          bindAddr: string;
          bindPort: number;
        };
        if (name === "cancel-tcpip-forward") {
          listeners.get(`${bindAddr}:${bindPort}`)?.close();
          return void accept?.();
        }
        if (name !== "tcpip-forward") return void reject?.();
        const listener = net.createServer({ allowHalfOpen: true }, (socket) => {
          socket.on("error", () => {});
          client.forwardOut(
            bindAddr,
            bindPort,
            "127.0.0.1",
            socket.remotePort ?? 0,
            (error, channel) => {
              if (error) return void socket.destroy();
              channel.on("error", () => {});
              channel.on("close", () => socket.destroy());
              // ssh2's server channels close on end(), sshd only says it
              // is done sending.
              channel.pipe(socket).pipe(channel, { end: false });
              socket.on("end", () =>
                (channel as unknown as { eof(): void }).eof(),
              );
              socket.on("close", () => channel.end());
            },
          );
        });
        listener.once("error", () => reject?.());
        listener.listen(bindPort, "127.0.0.1", () => {
          listeners.set(`${bindAddr}:${bindPort}`, listener);
          accept?.();
        });
      });
      let sessions = 0;
      client.on("session", (acceptSession, rejectSession) => {
        if (sessions >= (faults.maxSessions ?? Infinity)) {
          return void rejectSession();
        }
        sessions += 1;
        const session = acceptSession();
        session.once("close", () => (sessions -= 1));
        session.on("env", (accept) => accept?.());
        session.on("pty", (accept) => accept?.());
        session.on("auth-agent", (accept) => {
          forwarding = client;
          accept?.();
        });
        session.on("sftp", (accept, reject) => {
          if (faults.noSftp) return void reject?.();
          serveSftp(accept(), home, faults, tmp);
        });
        session.on("exec", (accept, _reject, info) => {
          const stream = accept();
          commands.push(info.command);
          for (const [pattern, answer] of stub) {
            if (!pattern.test(info.command)) continue;
            if (answer.stdout) stream.write(answer.stdout);
            if (answer.stderr) stream.stderr.write(answer.stderr);
            stream.exit(answer.code ?? 0);
            stream.end();
            return;
          }
          if (faults.noShell) {
            stream.write("This service allows sftp connections only.\n");
            stream.exit(1);
            stream.end();
            return;
          }
          const command = tmp
            ? info.command.replaceAll("/tmp/termix-", `${tmp}/termix-`)
            : info.command;
          const child = spawn(
            "sh",
            ["-c", `${faults.prefix ?? ""}${command}`],
            {
              cwd: home,
              env: { ...process.env, HOME: home, LC_ALL: "C" },
            },
          );
          child.stdout.pipe(stream, { end: false });
          child.stderr.pipe(stream.stderr, { end: false });
          stream.on("data", (chunk: Buffer) => child.stdin.write(chunk));
          stream.on("end", () => child.stdin.end());
          stream.on("close", () => child.kill());
          child.stdin.on("error", () => {});
          child.on("close", (code) => {
            try {
              stream.exit(code ?? 1);
              stream.end();
            } catch {
              // the client went away first
            }
          });
        });
      });
    });
  });

  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, "127.0.0.1", resolve),
  );
  const { port } = server.address() as AddressInfo;
  return {
    port,
    commands,
    stub,
    faults,
    openAgent: () =>
      new Promise((resolve, reject) => {
        if (!forwarding) return reject(new Error("No agent was forwarded"));
        // ssh2's server has no call for this one, so it borrows x11's.
        const { _protocol: protocol } = forwarding as unknown as {
          _protocol: Record<string, (...args: number[]) => void>;
        };
        const x11 = protocol.x11;
        protocol.x11 = protocol.openssh_authAgent;
        try {
          forwarding.x11("", 0, (error, channel) =>
            error ? reject(error) : resolve(channel),
          );
        } finally {
          protocol.x11 = x11;
        }
      }),
    connections: () => clients.size,
    drop: (keep = 0) => {
      const cut = [...clients].slice(keep);
      for (const client of cut) client.end();
      return cut.length;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of clients) client.end();
        server.close(() => resolve());
      }),
  };
}

/** A ctx.ssh.connect that really dials the host, for the mock context. */
export async function dialHost(host: unknown) {
  const target = host as { ip: string; port: number; username: string };
  const client = new Client();
  await new Promise<void>((resolve, reject) => {
    client.once("ready", () => {
      client.setNoDelay(true);
      resolve();
    });
    // A connection that dies early errors twice, so this one stays on.
    client.on("error", reject);
    client.connect({
      host: target.ip,
      port: target.port,
      username: target.username,
      password: "secret",
    });
  });
  return {
    client: client as never,
    jumpClient: null,
    host: host as never,
    dispose: () => client.end(),
  };
}
