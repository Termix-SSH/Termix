import type { Duplex } from "node:stream";
import { StreamPort } from "../rpc.js";
import { joinStream, plainConfig, portAsSocket } from "../transport-bridge.js";
import {
  CAPTURE_STDERR_BYTES,
  execCaptureFile,
  hostIdOf,
  recordExec,
} from "../../exec-capture.js";
import {
  type AnyFn,
  scrubSecrets,
  type SshClientLike,
  type SpecialCtx,
  type NodeChannel,
  plainObject,
  plainArg,
  pump,
} from "../bridge-values.js";
import { BridgeCore } from "../bridge-core.js";

/** A remote forward connection the plugin does not answer is rejected. */
const TCP_ANSWER_MS = 10_000;

export function installSshCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;
  const ctx = bridge.ctx as unknown as SpecialCtx;

  // SSH: the ssh2 client stays in core. The child gets a handle and asks
  // for channels by name; data moves on credit based streams.
  endpoint.handle("ssh.connect", async ([host, options]) => {
    const connection = await ctx.ssh.connect(
      host,
      connectOptions(bridge, options),
    );
    const id = bridge.addRef("client", connection.client);
    watchClient(bridge, id, connection.client);
    bridge.clientHosts.set(connection.client as object, hostIdOf(host));
    return {
      client: { $ssh: id },
      host: (await bridge.mayReadCredentials())
        ? connection.host
        : scrubSecrets(connection.host),
      dispose: () => {
        releaseClient(bridge, id);
        connection.dispose();
      },
    };
  });
  endpoint.handle("ssh.withConnection", async ([host, options, fn]) => {
    if (typeof fn !== "function") throw new Error("A callback is needed");
    return await ctx.ssh.withConnection(
      host,
      options,
      async (client: unknown) => {
        const id = bridge.addRef("client", client);
        bridge.clientHosts.set(client as object, hostIdOf(host));
        try {
          return await (fn as AnyFn)({ $ssh: id });
        } finally {
          releaseClient(bridge, id);
        }
      },
    );
  });
  endpoint.handle("ssh.exec", ([id, command, options]) =>
    openChannel(bridge, id, "exec", [String(command), plainObject(options)]),
  );
  endpoint.handle("ssh.shell", ([id, window, options]) =>
    openChannel(bridge, id, "shell", [
      plainObject(window),
      plainObject(options),
    ]),
  );
  endpoint.handle("ssh.channel", ([id, method, args]) => {
    const channel = bridge.ref<Record<string, AnyFn>>(id, "channel");
    if (!["setWindow", "signal", "close"].includes(String(method))) {
      throw new Error(`Channel method ${method} is not available`);
    }
    const list = Array.isArray(args) ? args : [];
    return channel[String(method)](...list.map(plainArg));
  });
  endpoint.handle("ssh.end", ([id]) => {
    const client = bridge.ref<{ end: () => void }>(id, "client");
    client.end();
    bridge.refs.delete(String(id));
    return true;
  });
  endpoint.handle("ssh.sftp", async ([id]) => {
    const client = bridge.ref<{ sftp: (cb: AnyFn) => void }>(id, "client");
    const sftp = await new Promise((resolve, reject) =>
      client.sftp((err: unknown, s: unknown) =>
        err ? reject(err) : resolve(s),
      ),
    );
    const ref = bridge.addRef("sftp", sftp);
    (sftp as { once?: (e: string, fn: AnyFn) => void }).once?.("close", () =>
      bridge.refs.delete(ref),
    );
    return { $sftp: ref };
  });
  endpoint.handle("ssh.forwardOut", ([id, srcIP, srcPort, dstIP, dstPort]) => {
    const client = bridge.ref<{ forwardOut: AnyFn }>(id, "client");
    return new Promise((resolve, reject) => {
      client.forwardOut(
        String(srcIP),
        Number(srcPort) || 0,
        String(dstIP),
        Number(dstPort),
        (err: Error | undefined, stream: Duplex) => {
          if (err) return reject(err);
          const port = endpoint.openStream();
          bridge.track(stream, port, joinStream(stream, port));
          resolve(port);
        },
      );
    });
  });

  // Remote forwards: the host listens, and each connection it gets is
  // offered to the plugin, which accepts or rejects it.
  endpoint.handle("ssh.forwardIn", ([id, bindHost, bindPort]) => {
    const client = bridge.ref<SshClientLike>(id, "client");
    watchTcp(bridge, String(id), client);
    return new Promise((resolve, reject) =>
      client.forwardIn(
        String(bindHost),
        Number(bindPort) || 0,
        (err: Error | undefined, port: number) =>
          err ? reject(err) : resolve(port),
      ),
    );
  });
  endpoint.handle("ssh.unforwardIn", ([id, bindHost, bindPort]) => {
    const client = bridge.ref<SshClientLike>(id, "client");
    return new Promise((resolve, reject) =>
      client.unforwardIn(
        String(bindHost),
        Number(bindPort) || 0,
        (err: Error | undefined) => (err ? reject(err) : resolve(true)),
      ),
    );
  });
  endpoint.handle("ssh.acceptTcp", ([tid, port]) => {
    const pending = bridge.pendingTcp.get(String(tid));
    if (!pending || !(port instanceof StreamPort)) return false;
    bridge.pendingTcp.delete(String(tid));
    clearTimeout(pending.timer);
    const channel = pending.accept();
    bridge.track(channel, port, joinStream(channel, port));
    return true;
  });
  endpoint.handle("ssh.rejectTcp", ([tid]) => {
    const pending = bridge.pendingTcp.get(String(tid));
    if (!pending) return false;
    bridge.pendingTcp.delete(String(tid));
    clearTimeout(pending.timer);
    pending.reject();
    return true;
  });

  // The plugin's end of a stream above went away.
  endpoint.handle("stream.close", ([sid]) => {
    const stream = bridge.openStreams.get(String(sid));
    bridge.openStreams.delete(String(sid));
    stream?.destroy();
    return true;
  });

  // setNoDelay on the plugin's end reaches the real socket.
  endpoint.handle("stream.noDelay", ([sid, on]) => {
    const stream = bridge.openStreams.get(String(sid)) as
      (Duplex & { setNoDelay?: (on: boolean) => void }) | undefined;
    stream?.setNoDelay?.(on !== false);
    return true;
  });
}

/** ssh.connect options from the plugin, with a sock turned back into a stream. */
function connectOptions(
  bridge: BridgeCore,
  options: unknown,
): Record<string, unknown> {
  const { sockStream, sockPort, ...rest } = plainObject(options);
  if (sockStream !== undefined) {
    return { ...rest, sock: bridge.takeStream(sockStream) };
  }
  if (sockPort instanceof StreamPort) {
    return { ...rest, sock: portAsSocket(sockPort) };
  }
  return rest;
}

function watchTcp(bridge: BridgeCore, id: string, client: SshClientLike): void {
  if (bridge.tcpWatched.has(id)) return;
  bridge.tcpWatched.add(id);
  client.on(
    "tcp connection",
    (info: unknown, accept: () => Duplex, reject: () => void) => {
      if (bridge.closed || !bridge.refs.has(id)) {
        reject();
        return;
      }
      const tid = `tcp${bridge.nextRef++}`;
      const timer = setTimeout(() => {
        bridge.pendingTcp.delete(tid);
        reject();
      }, TCP_ANSWER_MS);
      timer.unref?.();
      bridge.pendingTcp.set(tid, { accept, reject, timer });
      bridge.endpoint.notify("ssh.tcpConnection", [id, plainConfig(info), tid]);
    },
  );
}

/** The plugin is done with a client, so both sides forget it. */
export function releaseClient(bridge: BridgeCore, id: string): void {
  bridge.refs.delete(id);
  if (!bridge.closed) bridge.endpoint.notify("ssh.released", [id]);
}

export function watchClient(
  bridge: BridgeCore,
  id: string,
  client: unknown,
): void {
  const emitter = client as { once?: (e: string, fn: AnyFn) => void };
  emitter.once?.("close", () => {
    bridge.tcpWatched.delete(id);
    if (!bridge.refs.has(id)) return;
    bridge.refs.delete(id);
    if (!bridge.closed) bridge.endpoint.notify("ssh.closed", [id]);
  });
}

function openChannel(
  bridge: BridgeCore,
  id: unknown,
  kind: "exec" | "shell",
  args: unknown[],
): Promise<unknown> {
  const client = bridge.ref<Record<string, AnyFn>>(id, "client");
  const endpoint = bridge.endpoint;
  return new Promise((resolve, reject) => {
    client[kind].call(
      client,
      ...args,
      (err: Error | undefined, stream: NodeChannel) => {
        if (err) return reject(err);
        const out = endpoint.openStream();
        const errPort = endpoint.openStream();
        const channelId = bridge.addRef("channel", stream);
        pump(stream, out);
        pump(stream.stderr, errPort);
        out.on("data", (chunk: Uint8Array) => {
          if (!stream.write(chunk)) {
            out.pause();
            stream.once("drain", () => out.resume());
          }
        });
        out.on("remote-end", () => stream.end());
        let exit: { code?: number | null; signal?: string } = {};
        stream.on("exit", (code: number | null, signal?: string) => {
          exit = { code, signal };
        });
        stream.on("close", (code?: number | null, signal?: string) => {
          if (code !== undefined) exit = { code, signal };
          errPort.end();
          out.endMeta = exit;
          out.end();
          bridge.refs.delete(channelId);
        });
        if (kind === "exec" && execCaptureFile()) {
          captureChannel(bridge, client, String(args[0]), stream);
        }
        resolve({ out, err: errPort, channel: channelId });
      },
    );
  });
}

/** Test only: records a raw exec channel for TERMIX_LAB_EXEC_CAPTURE. */
function captureChannel(
  bridge: BridgeCore,
  client: object,
  command: string,
  stream: NodeChannel,
): void {
  const started = Date.now();
  let stderr = "";
  stream.stderr.on("data", (chunk: Buffer) => {
    if (stderr.length < CAPTURE_STDERR_BYTES) stderr += chunk.toString("utf8");
  });
  let code: number | null = null;
  let signal: string | null = null;
  stream.on("exit", (c: number | null, s?: string) => {
    code = typeof c === "number" ? c : null;
    signal = s ?? null;
  });
  stream.on("close", (c?: number | null, s?: string) => {
    if (typeof c === "number") code = c;
    if (s) signal = s;
    recordExec({
      plugin: bridge.pluginId,
      hostId: bridge.clientHosts.get(client) ?? null,
      command,
      code,
      signal,
      stderr,
      ms: Date.now() - started,
      via: "channel",
    });
  });
}
