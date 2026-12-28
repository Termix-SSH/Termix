/** ssh2 clients that live in core, reached through handles. */
import { EventEmitter } from "node:events";
import { Duplex } from "node:stream";
import { type StreamPort } from "../rpc.js";
import { joinStream } from "../transport-bridge.js";
import { sftpProxy } from "./sftp-proxy.js";
import { portStream } from "./port-stream.js";
import { type AnyFn, endpoint } from "./process.js";

const sshClients = new Map<string, EventEmitter>();

/**
 * ssh.connect options with a sock that can cross: a stream from forwardOut
 * goes back by id (core holds the channel), any other stream as a port.
 */
export function connectOptions(options: unknown): unknown {
  const opts = options as Record<string, unknown> | undefined;
  const sock = opts?.sock as
    (NodeJS.ReadWriteStream & { termixStreamId?: string }) | undefined;
  if (!opts || !sock) return options;
  const { sock: _sock, ...rest } = opts;
  if (typeof sock.termixStreamId === "string") {
    return { ...rest, sockStream: sock.termixStreamId };
  }
  const port = endpoint.openStream();
  joinStream(sock as unknown as Duplex, port);
  return { ...rest, sockPort: port };
}

export function sshClient(id: string): EventEmitter {
  const existing = sshClients.get(id);
  if (existing) return existing;
  const client = new EventEmitter() as EventEmitter & Record<string, unknown>;
  const channelCall = (
    kind: "ssh.exec" | "ssh.shell",
    args: unknown[],
    cb: AnyFn,
  ) => {
    endpoint
      .call(kind, [id, ...args])
      .then((value) => cb(undefined, sshChannel(value as never)))
      .catch((error) => cb(error));
  };
  client.exec = (command: string, optionsOrCb: unknown, maybeCb?: AnyFn) => {
    const cb = (
      typeof optionsOrCb === "function" ? optionsOrCb : maybeCb
    ) as AnyFn;
    const options = typeof optionsOrCb === "function" ? {} : optionsOrCb;
    channelCall("ssh.exec", [command, options], cb);
    return true;
  };
  client.shell = (...args: unknown[]) => {
    const cb = args.pop() as AnyFn;
    const [window, options] = args;
    channelCall("ssh.shell", [window ?? {}, options ?? {}], cb);
    return true;
  };
  client.sftp = (cb: AnyFn) => {
    endpoint
      .call("ssh.sftp", [id])
      .then((value) =>
        cb(
          undefined,
          sftpProxy((value as { $sftp: string }).$sftp, endpoint, client),
        ),
      )
      .catch((error) => cb(error));
    return true;
  };
  client.forwardOut = (
    srcIP: string,
    srcPort: number,
    dstIP: string,
    dstPort: number,
    cb: AnyFn,
  ) => {
    endpoint
      .call("ssh.forwardOut", [id, srcIP, srcPort, dstIP, dstPort])
      .then((value) => cb(undefined, portStream(value as StreamPort, endpoint)))
      .catch((error) => cb(error));
    return true;
  };
  client.forwardIn = (bindHost: string, bindPort: number, cb?: AnyFn) => {
    endpoint
      .call("ssh.forwardIn", [id, bindHost, bindPort])
      .then((port) => cb?.(undefined, port))
      .catch((error) => cb?.(error));
    return true;
  };
  client.unforwardIn = (bindHost: string, bindPort: number, cb?: AnyFn) => {
    endpoint
      .call("ssh.unforwardIn", [id, bindHost, bindPort])
      .then(() => cb?.(undefined))
      .catch((error) => cb?.(error));
    return true;
  };
  client.end = () => {
    sshClients.delete(id);
    endpoint.notify("ssh.end", [id]);
  };
  sshClients.set(id, client);
  return client;
}

export function forgetSshClient(id: string): void {
  sshClients.delete(id);
}

// A connection to a remote forward: the plugin's "tcp connection" listener
// accepts or rejects it, and an accepted one is a stream to core's channel.
endpoint.handle("ssh.tcpConnection", ([id, info, tid]) => {
  const client = sshClients.get(String(id));
  if (!client || client.listenerCount("tcp connection") === 0) {
    endpoint.notify("ssh.rejectTcp", [tid]);
    return true;
  }
  let answered = false;
  const accept = () => {
    answered = true;
    const port = endpoint.openStream();
    endpoint.notify("ssh.acceptTcp", [tid, port]);
    return portStream(port, endpoint);
  };
  const reject = () => {
    if (answered) return;
    answered = true;
    endpoint.notify("ssh.rejectTcp", [tid]);
  };
  client.emit("tcp connection", info, accept, reject);
  return true;
});

// Disposed on purpose, so listeners for a lost connection stay quiet.
endpoint.handle("ssh.released", ([id]) => sshClients.delete(String(id)));

endpoint.handle("ssh.closed", ([id]) => {
  const client = sshClients.get(String(id));
  sshClients.delete(String(id));
  client?.emit("close");
  return true;
});

function sshChannel(value: {
  out: StreamPort;
  err: StreamPort;
  channel: string;
}) {
  const { out, err, channel } = value;
  const stream = out as StreamPort & Record<string, unknown>;
  stream.stderr = err;
  for (const method of ["setWindow", "signal"]) {
    stream[method] = (...args: unknown[]) =>
      endpoint.notify("ssh.channel", [channel, method, args]);
  }
  stream.close = () => endpoint.notify("ssh.channel", [channel, "close", []]);
  let exit: { code?: number | null; signal?: string } = {};
  out.on("remote-end", (meta: typeof exit | undefined) => {
    exit = meta ?? {};
    out.emit("exit", exit.code, exit.signal);
    // The remote side is done; finish our half so close fires.
    if (!out.writableEnded) out.end();
  });
  err.on("remote-end", () => {
    if (!err.writableEnded) err.end();
  });
  out.on("close", () => {
    if (
      !err.destroyed &&
      err.listenerCount("data") === 0 &&
      err.listenerCount("readable") === 0
    ) {
      err.destroy();
    }
  });
  // ssh2 passes the exit code to close listeners.
  const emit = out.emit.bind(out);
  out.emit = ((event: string | symbol, ...args: unknown[]) =>
    event === "close" && args.length === 0
      ? emit("close", exit.code, exit.signal)
      : emit(event, ...args)) as typeof out.emit;
  return stream;
}
