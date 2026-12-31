/** Desktop local access that hands out streams. */
import { type StreamPort } from "../rpc.js";
import { portStream } from "./port-stream.js";
import { type AnyFn, endpoint } from "./process.js";

export async function localPluginFetch(
  origin: unknown,
  subPath: unknown,
  init?: Record<string, unknown>,
) {
  const { signal, body, ...rest } = (init ?? {}) as Record<string, unknown> & {
    signal?: AbortSignal;
  };
  signal?.throwIfAborted();
  let bodyPort: StreamPort | undefined;
  const plainBody =
    typeof body === "string" || Buffer.isBuffer(body) ? body : undefined;
  if (body && plainBody === undefined) {
    const port = endpoint.openStream();
    bodyPort = port;
    (body as NodeJS.ReadableStream).pipe(port);
  }
  const call = endpoint.call("desktop.local.pluginFetch", [
    origin,
    subPath,
    { ...rest, ...(plainBody !== undefined ? { body: plainBody } : {}) },
    bodyPort,
  ]);
  const r = (await (signal
    ? Promise.race([
        call,
        new Promise<never>((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        ),
      ])
    : call)) as {
    status: number;
    ok: boolean;
    headers: Record<string, string>;
    body: StreamPort | null;
  };
  const stream = r.body
    ? portStream(r.body, endpoint, { allowHalfOpen: false })
    : null;
  if (signal && stream) {
    const abort = () => stream.destroy();
    if (signal.aborted) abort();
    else {
      signal.addEventListener("abort", abort, { once: true });
      stream.once("close", () => signal.removeEventListener("abort", abort));
    }
  }
  return {
    status: r.status,
    ok: r.ok,
    headers: {
      get: (name: string) => r.headers[String(name).toLowerCase()] ?? null,
    },
    body: stream as AsyncIterable<Uint8Array> | null,
    text: async () => {
      if (!stream) return "";
      const parts: Buffer[] = [];
      for await (const chunk of stream) parts.push(Buffer.from(chunk));
      return Buffer.concat(parts).toString("utf8");
    },
  };
}

export async function localPty(options?: unknown) {
  const result = (await endpoint.call("desktop.local.pty.spawn", [
    options ?? {},
  ])) as {
    pid: number;
    shell: string;
    stream: StreamPort;
    resize: AnyFn;
    kill: AnyFn;
  };
  const port = result.stream;
  const dataHandlers = new Set<(data: string) => void>();
  const exitHandlers = new Set<(code: number) => void>();
  port.on("data", (chunk: { d?: unknown }) => {
    const text = typeof chunk?.d === "string" ? chunk.d : "";
    if (!text) return;
    for (const handler of dataHandlers) handler(text);
  });
  port.on("remote-end", (meta: { code?: unknown } | undefined) => {
    const code = Number(meta?.code ?? 0);
    for (const handler of exitHandlers) handler(code);
  });
  port.on("error", () => {});
  return {
    pid: result.pid,
    shell: result.shell,
    write: (data: string) => {
      if (typeof data === "string" && !port.destroyed) {
        port.write({ d: data, b: false });
      }
    },
    resize: (cols: number, rows: number) =>
      void Promise.resolve(result.resize(cols, rows)).catch(() => {}),
    kill: () => void Promise.resolve(result.kill()).catch(() => {}),
    onData: (handler: (data: string) => void) => {
      dataHandlers.add(handler);
      return () => void dataHandlers.delete(handler);
    },
    onExit: (handler: (code: number) => void) => {
      exitHandlers.add(handler);
      return () => void exitHandlers.delete(handler);
    },
  };
}
