import { StreamPort } from "../rpc.js";
import {
  SandboxError,
  type NodeReadable,
  type NodeWritable,
  plainObject,
  stringRecord,
  pump,
} from "../bridge-values.js";
import { BridgeCore } from "../bridge-core.js";

export function installDesktopCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;

  // Desktop local access. Plain calls use the generic handler; these hand
  // out streams.
  endpoint.handle(
    "desktop.local.pluginFetch",
    async ([origin, subPath, init, bodyPort]) => {
      const opts = plainObject(init);
      const body =
        bodyPort instanceof StreamPort
          ? bodyPort
          : typeof opts.body === "string" || Buffer.isBuffer(opts.body)
            ? opts.body
            : undefined;
      const response = (await bridge.callCtx(
        "desktop.local.pluginFetch",
        String(origin),
        String(subPath),
        {
          ...(typeof opts.method === "string" ? { method: opts.method } : {}),
          headers: stringRecord(opts.headers),
          ...(body !== undefined ? { body } : {}),
        },
      )) as {
        status: number;
        ok: boolean;
        headers: { forEach?: (fn: (v: string, k: string) => void) => void };
        body: AsyncIterable<Uint8Array> | null;
      };
      const headers: Record<string, string> = {};
      response.headers?.forEach?.((value, key) => {
        headers[key] = value;
      });
      let out: StreamPort | null = null;
      if (response.body) {
        const port = endpoint.openStream();
        out = port;
        const source = response.body;
        void (async () => {
          for await (const chunk of source) {
            if (!port.write(Buffer.from(chunk))) {
              await new Promise((resolve) => port.once("drain", resolve));
            }
            if (port.destroyed) return;
          }
          port.end();
        })().catch((error: Error) => port.destroy(error));
      }
      return {
        status: response.status,
        ok: response.ok,
        headers,
        body: out,
      };
    },
  );
  endpoint.handle("desktop.local.fs.openRead", async ([filePath]) => {
    const opened = (await bridge.callCtx(
      "desktop.local.fs.openRead",
      String(filePath),
    )) as { stream: NodeReadable; size: number };
    const port = endpoint.openStream();
    const source = opened.stream;
    bridge.track(source, port);
    pump(source, port);
    source.on("end", () => port.end());
    source.on("error", (error: Error) => port.destroy(error));
    port.on("close", () => source.destroy?.());
    return { stream: port, size: opened.size };
  });
  endpoint.handle("desktop.local.fs.openDownload", async ([options, input]) => {
    if (!(input instanceof StreamPort)) {
      throw new SandboxError("A download needs its stream", "SANDBOX_VALUE");
    }
    const download = (await bridge.callCtx(
      "desktop.local.fs.openDownload",
      plainObject(options),
    )) as {
      path: string;
      stream: NodeWritable;
      publish: (o?: unknown) => Promise<string>;
      abort: () => Promise<void>;
    };
    const sink = download.stream;
    const written = new Promise<void>((resolve, reject) => {
      input.on("data", (chunk: Buffer) => {
        if (!sink.write(chunk)) {
          input.pause();
          sink.once("drain", () => input.resume());
        }
      });
      input.on("end", () => {
        sink.end();
        if (!input.writableEnded) input.end();
      });
      input.on("error", (error: Error) => {
        sink.destroy?.(error);
        reject(error);
      });
      sink.on("finish", () => {
        if (!input.destroyed) input.destroy();
        resolve();
      });
      sink.on("error", (error: Error) => {
        if (!input.destroyed) input.destroy(error);
        reject(error);
      });
    });
    written.catch(() => {});
    return {
      path: download.path,
      publish: async (publishOptions?: unknown) => {
        await written;
        const opts = plainObject(publishOptions);
        return download.publish(
          typeof opts.overwrite === "boolean"
            ? { overwrite: opts.overwrite }
            : undefined,
        );
      },
      abort: async () => {
        input.destroy();
        await download.abort();
      },
    };
  });
  endpoint.handle("desktop.local.pty.spawn", async ([options]) => {
    const pty = (await bridge.callCtx(
      "desktop.local.pty.spawn",
      plainObject(options),
    )) as {
      pid: number;
      shell: string;
      write: (data: string) => void;
      resize: (cols: number, rows: number) => void;
      kill: () => void;
      onData: (fn: (data: string) => void) => () => void;
      onExit: (fn: (code: number) => void) => () => void;
    };
    const port = endpoint.openStream();
    const offData = pty.onData((data) => {
      if (!port.destroyed) port.write({ d: data, b: false });
    });
    const offExit = pty.onExit((code) => {
      port.endMeta = { code };
      port.end();
    });
    port.on("data", (chunk: { d?: unknown }) => {
      if (typeof chunk?.d === "string") pty.write(chunk.d);
    });
    port.on("close", () => {
      offData();
      offExit();
    });
    return {
      pid: pty.pid,
      shell: pty.shell,
      stream: port,
      resize: (cols: unknown, rows: unknown) =>
        pty.resize(Number(cols), Number(rows)),
      kill: () => pty.kill(),
    };
  });
}
