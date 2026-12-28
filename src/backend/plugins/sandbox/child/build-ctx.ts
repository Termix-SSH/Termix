/** The ctx a sandboxed plugin gets: every method is a call to core. */
import { Duplex } from "node:stream";
import { type StreamPort } from "../rpc.js";
import { joinStream } from "../transport-bridge.js";
import { portStream } from "./port-stream.js";
import {
  type AnyFn,
  als,
  config,
  disposables,
  endpoint,
  hybrid,
  setPath,
} from "./process.js";
import { provideHostLocks, statusProviderFor } from "./host-providers.js";
import { promptArg, sshPrepare, sshOpenTransport } from "./ssh-transport.js";
import { connectOptions, forgetSshClient, sshClient } from "./ssh-client.js";
import { localPluginFetch, localPty } from "./desktop-local.js";
import { sshAuthProvider, loginMethod } from "./auth-providers.js";
import {
  serveSyncProvider,
  makeRouter,
  rbacMiddleware,
} from "./http-routes.js";
import { wsRoutes, upgradeRoutes } from "./ws-routes.js";
import { dbClient, dbBatch, dbRefs } from "./database.js";

const SYNC_PROVIDE = "sync.provide"; // plugin-id-ok: ctx.sync is a core namespace

/** Methods that hand back a function to stop or remove what they set up. */
const RETURNS_DISPOSER =
  /^(events\.on|settings\.onChange|settings\.onValidate|schedule\.(every|after)|.*\.provide|.*\.subscribe|.*\.serve|operations\.register.*|hosts\.import\.registerImportNormalizer|hosts\.trackSession)$/;

type Ctx = Record<string, unknown>;

/** Whether core offers this method to the plugin. */
type Has = (dotted: string) => boolean;

export function buildCtx(): Ctx {
  const ctx: Ctx = {};
  for (const [dotted, value] of Object.entries(config.values)) {
    setPath(ctx, dotted, value);
  }
  for (const dotted of config.functions) {
    setPath(ctx, dotted, (...args: unknown[]) => {
      const call = endpoint.call(`ctx.${dotted}`, args);
      if (RETURNS_DISPOSER.test(dotted)) return hybrid(call, dotted);
      // Some SDK calls return void in process. Mark an ignored RPC rejection
      // handled while keeping the original rejection available to callers.
      void call.catch(() => {});
      return call;
    });
  }
  for (const [dotted, reason] of config.refused ?? []) {
    setPath(ctx, dotted, () => {
      throw Object.assign(
        new Error(
          `ctx.${dotted} is not available to sandboxed plugins: ${reason}`,
        ),
        { code: "SANDBOX_UNSUPPORTED" },
      );
    });
  }

  const offered = new Set(config.functions);
  const has: Has = (dotted) => offered.has(dotted);
  addDeclared(ctx, has);
  addProcessAndLogin(ctx, has);
  addLocal(ctx);
  addServing(ctx, has);
  addDatabase(ctx, has);
  addSsh(ctx, has);
  addCoreCalls(ctx, has);
  addProviders(ctx, has);
  addTransports(ctx, has);
  addDesktopLocal(ctx, has);
  return ctx;
}

/** What the manifest must list: schedules, event topics, registry keys. */
function addDeclared(ctx: Ctx, has: Has): void {
  // Same checks core makes, but thrown here at once, the way an in-process
  // ctx throws, so a mistake stops activate instead of only logging.
  const sandbox = config.manifest.sandbox ?? {};
  const undeclared = (what: string) =>
    Object.assign(new Error(what), { code: "SANDBOX_UNDECLARED" });
  const remote =
    (dotted: string) =>
    (...args: unknown[]) =>
      hybrid(endpoint.call(`ctx.${dotted}`, args), dotted);
  if (has("schedule.every")) {
    const schedules = new Set((sandbox.schedules ?? []).map((s) => s.id));
    const call = remote("schedule.every");
    setPath(
      ctx,
      "schedule.every",
      (ms: number, fn: AnyFn, options?: { id?: string }) => {
        if (!options?.id || !schedules.has(options.id)) {
          throw undeclared(
            `ctx.schedule.every needs an id listed in the manifest's sandbox.schedules (got "${options?.id ?? ""}")`,
          );
        }
        return call(ms, fn, options);
      },
    );
  }
  if (has("events.on")) {
    const topics = new Set(sandbox.events ?? []);
    const call = remote("events.on");
    setPath(ctx, "events.on", (topic: string, listener: AnyFn) => {
      if (!topics.has(topic)) {
        throw undeclared(
          `ctx.events.on("${topic}") needs the topic listed in the manifest's sandbox.events`,
        );
      }
      return call(topic, listener);
    });
  }
  if (has("registry.provide")) {
    const keys = new Set(sandbox.registry ?? []);
    const call = remote("registry.provide");
    setPath(ctx, "registry.provide", (key: string, value: unknown) => {
      if (!keys.has(key)) {
        throw undeclared(
          `ctx.registry.provide("${key}") needs the key listed in the manifest's sandbox.registry`,
        );
      }
      return call(key, value);
    });
  }
}

function addProcessAndLogin(ctx: Ctx, has: Has): void {
  if (has("process.run")) {
    setPath(ctx, "process.run", async (...args: unknown[]) => {
      const handle = (await endpoint.call("ctx.process.run", args)) as {
        pid?: number;
        onStdout: AnyFn;
        onStderr: AnyFn;
        kill: AnyFn;
        waitExit: () => Promise<unknown>;
      };
      const exited = handle.waitExit();
      // Same as core: a caller that never awaits exited sees no rejection.
      exited.catch(() => {});
      return {
        pid: handle.pid,
        onStdout: (listener: AnyFn) =>
          void Promise.resolve(handle.onStdout(listener)).catch(() => {}),
        onStderr: (listener: AnyFn) =>
          void Promise.resolve(handle.onStderr(listener)).catch(() => {}),
        kill: (signal?: string) =>
          void Promise.resolve(handle.kill(signal)).catch(() => {}),
        exited,
      };
    });
  }
  if (has("auth.registerSshAuthProvider")) {
    setPath(ctx, "auth.registerSshAuthProvider", sshAuthProvider);
  }
  if (has("auth.registerLoginMethod")) {
    setPath(ctx, "auth.registerLoginMethod", loginMethod);
  }
  if (has("auth.completeRedirectLogin")) {
    setPath(
      ctx,
      "auth.completeRedirectLogin",
      async (methodId: string, _req: unknown, res: unknown) => {
        await endpoint.call("ctx.auth.completeRedirectLogin", [methodId]);
        // Core answered on the live response; end this request quietly.
        (res as { termixHandOff?: () => void })?.termixHandOff?.();
      },
    );
  }
}

function addLocal(ctx: Ctx): void {
  // Answered here: core would only be asked who it is already acting as.
  setPath(ctx, "currentActor", () => als.getStore()?.userId || undefined);
  setPath(ctx, "disposables.add", (dispose: AnyFn) => {
    disposables.push(dispose);
    return () => {
      const index = disposables.indexOf(dispose);
      if (index >= 0) disposables.splice(index, 1);
    };
  });
  for (const level of ["debug", "info", "warn", "success"]) {
    setPath(ctx, `log.${level}`, (message: unknown) => {
      endpoint.notify("log", [level, String(message)]);
    });
  }
  setPath(ctx, "log.error", (message: unknown, error?: unknown) => {
    const detail = error instanceof Error ? `: ${error.message}` : "";
    endpoint.notify("log", ["error", `${String(message)}${detail}`]);
  });
}

function addServing(ctx: Ctx, has: Has): void {
  if (has("http.router")) setPath(ctx, "http.router", makeRouter);
  setPath(
    ctx,
    "http.baseUrl",
    (req: { termixBaseUrl?: string }) => req?.termixBaseUrl ?? "",
  );
  if (has("ws.route")) {
    setPath(
      ctx,
      "ws.route",
      (routePath: string, handler: AnyFn, options?: unknown) => {
        wsRoutes.set(routePath, handler);
        endpoint.notify("ws.route", [routePath, options]);
      },
    );
  }
  if (has("ws.upgrade")) {
    setPath(
      ctx,
      "ws.upgrade",
      (routePath: string, handler: AnyFn, options?: unknown) => {
        upgradeRoutes.set(routePath, handler);
        endpoint.notify("ws.upgrade", [routePath, options]);
      },
    );
  }
  if (has("rbac.require")) setPath(ctx, "rbac.require", rbacMiddleware);
}

function addDatabase(ctx: Ctx, has: Has): void {
  if (has("db.define")) {
    setPath(ctx, "db.define", async (definition: { name: string }) => {
      await endpoint.call("db.define", [definition]);
      const { buildTable } =
        await import("@termix-ssh/plugin-sdk/table-builder");
      return buildTable(config.pluginId, definition as never);
    });
  }
  if (has("db.client")) setPath(ctx, "db.client", dbClient);
  if (has("db.refs")) setPath(ctx, "db.refs", dbRefs);
  setPath(ctx, "db.batch", dbBatch);
}

function addSsh(ctx: Ctx, has: Has): void {
  if (has("ssh.connect")) {
    setPath(ctx, "ssh.connect", async (host: unknown, options?: unknown) => {
      const result = (await endpoint.call("ssh.connect", [
        host,
        connectOptions(options),
      ])) as {
        client: { $ssh: string };
        host: unknown;
        dispose: AnyFn;
      };
      return {
        client: sshClient(result.client.$ssh),
        jumpClient: null,
        host: result.host,
        dispose: () => {
          forgetSshClient(result.client.$ssh);
          void Promise.resolve(result.dispose()).catch(() => {});
        },
      };
    });
  }
  if (has("ssh.withConnection")) {
    setPath(
      ctx,
      "ssh.withConnection",
      (host: unknown, options: unknown, fn: AnyFn) =>
        endpoint.call("ssh.withConnection", [
          host,
          options,
          async (ref: { $ssh: string }) => {
            try {
              return await fn(sshClient(ref.$ssh));
            } finally {
              forgetSshClient(ref.$ssh);
            }
          },
        ]),
    );
  }
  // Pure, so it never needs core.
  setPath(
    ctx,
    "ssh.autoResponses",
    (prompts: { prompt: string }[], password?: string) =>
      prompts.map((p) =>
        /password/i.test(p.prompt) && password ? password : "",
      ),
  );
}

function addCoreCalls(ctx: Ctx, has: Has): void {
  if (has("fetch")) {
    setPath(ctx, "fetch", async (url: string, init?: unknown) => {
      // An AbortSignal can't cross, so it stops the wait here instead.
      const { signal, ...rest } = (init ?? {}) as { signal?: AbortSignal };
      signal?.throwIfAborted();
      const call = endpoint.call("ctx.fetch", [url, rest]);
      const r = (await (signal
        ? Promise.race([
            call,
            new Promise<never>((_, reject) => {
              signal.addEventListener("abort", () => reject(signal.reason), {
                once: true,
              });
            }),
          ])
        : call)) as {
        status: number;
        statusText: string;
        headers: Record<string, string>;
        body: Uint8Array;
      };
      const nullBody = [101, 204, 205, 304].includes(r.status);
      return new Response(nullBody ? null : r.body, {
        status: r.status,
        statusText: r.statusText,
        headers: r.headers,
      });
    });
  }
  if (has("audit.record")) {
    setPath(ctx, "audit.record", (entry: Record<string, unknown>) =>
      endpoint.call("ctx.audit.record", [
        { ...entry, request: requestMeta(entry?.request) },
      ]),
    );
  }
  if (has("services.get")) {
    setPath(ctx, "services.get", async (service: string, options?: unknown) =>
      serviceProxy(
        (
          (await endpoint.call("services.get", [service, options ?? {}])) as {
            $svc: string;
          }
        ).$svc,
      ),
    );
  }
  if (has("audit.exportBatches")) {
    setPath(ctx, "audit.exportBatches", async function* (filters?: unknown) {
      const id = await endpoint.call("audit.exportBatches.open", [
        filters ?? {},
      ]);
      try {
        for (;;) {
          const next = (await endpoint.call("audit.exportBatches.next", [
            id,
          ])) as {
            done: boolean;
            value: unknown;
          };
          if (next.done) return;
          yield next.value;
        }
      } finally {
        await endpoint.call("audit.exportBatches.close", [id]).catch(() => {});
      }
    });
  }

  if (has("asUser")) {
    // Core checks the user and runs the callback under its token; what the
    // callback returns stays here, so a live object (an ssh client) does too.
    setPath(ctx, "asUser", async (userId: string, fn: AnyFn) => {
      let result: unknown;
      let failed = false;
      let failure: unknown;
      await endpoint.call("ctx.asUser", [
        userId,
        async () => {
          // Kept here too, so the plugin's own error class survives.
          try {
            result = await fn();
          } catch (error) {
            failed = true;
            failure = error;
          }
          return null;
        },
      ]);
      if (failed) throw failure;
      return result;
    });
  }
}

function addProviders(ctx: Ctx, has: Has): void {
  if (has("hosts.locks.provide")) {
    setPath(ctx, "hosts.locks.provide", provideHostLocks);
  }
  if (has("hosts.status.provide")) {
    setPath(ctx, "hosts.status.provide", (provider: Record<string, AnyFn>) =>
      hybrid(
        endpoint.call("hosts.status.provide", [statusProviderFor(provider)]),
        "hosts.status.provide",
      ),
    );
  }
  if (has(SYNC_PROVIDE)) {
    setPath(ctx, SYNC_PROVIDE, (provider: { handle: AnyFn }) => {
      if (typeof provider?.handle !== "function") {
        throw new Error("A sync provider needs handle(req, res, next)");
      }
      serveSyncProvider(provider);
      return hybrid(endpoint.call(SYNC_PROVIDE, []), SYNC_PROVIDE);
    });
  }
  if (has("ssh.transports.provide")) {
    setPath(
      ctx,
      "ssh.transports.provide",
      (provider: { claims: AnyFn; open: AnyFn }) =>
        hybrid(
          endpoint.call("ssh.transports.provide", [
            {
              claims: (hostId: unknown, host: unknown) =>
                provider.claims(hostId, host),
              // The plugin's stream to the host goes to core as a port.
              open: async (host: unknown) => {
                const stream = (await provider.open(host)) as Duplex;
                const port = endpoint.openStream();
                joinStream(stream, port);
                return port;
              },
            },
          ]),
          "ssh.transports.provide",
        ),
    );
  }
}

function addTransports(ctx: Ctx, has: Has): void {
  if (has("ssh.prepare")) setPath(ctx, "ssh.prepare", sshPrepare);
  if (has("ssh.openTransport")) {
    setPath(ctx, "ssh.openTransport", sshOpenTransport);
  }
  if (has("ssh.jumpChain")) {
    setPath(
      ctx,
      "ssh.jumpChain",
      async (jumpHosts: unknown, options?: Record<string, unknown>) => {
        const { prompt, ...rest } = options ?? {};
        const result = (await endpoint.call("ssh.jumpChain", [
          jumpHosts,
          { ...rest, ...promptArg(prompt) },
        ])) as { client: { $ssh: string }; host: unknown; dispose: AnyFn };
        return {
          client: sshClient(result.client.$ssh),
          jumpClient: null,
          host: result.host,
          dispose: () => {
            forgetSshClient(result.client.$ssh);
            void Promise.resolve(result.dispose()).catch(() => {});
          },
        };
      },
    );
  }
}

function addDesktopLocal(ctx: Ctx, has: Has): void {
  if (has("desktop.local.pluginFetch")) {
    setPath(ctx, "desktop.local.pluginFetch", localPluginFetch);
  }
  if (has("desktop.local.fs.openRead")) {
    setPath(ctx, "desktop.local.fs.openRead", async (filePath: unknown) => {
      const result = (await endpoint.call("desktop.local.fs.openRead", [
        filePath,
      ])) as { stream: StreamPort; size: number };
      return {
        stream: portStream(result.stream, endpoint, { allowHalfOpen: false }),
        size: result.size,
      };
    });
  }
  if (has("desktop.local.fs.openDownload")) {
    setPath(ctx, "desktop.local.fs.openDownload", async (options: unknown) => {
      const port = endpoint.openStream();
      const result = (await endpoint.call("desktop.local.fs.openDownload", [
        options,
        port,
      ])) as { path: string; publish: AnyFn; abort: AnyFn };
      return {
        path: result.path,
        stream: port,
        publish: (publishOptions?: unknown) => result.publish(publishOptions),
        abort: () => result.abort(),
      };
    });
  }
  if (has("desktop.local.pty.spawn")) {
    setPath(ctx, "desktop.local.pty.spawn", localPty);
  }
}

/** What core reads from a request for an audit line: the address and agent. */
function requestMeta(request: unknown): Record<string, unknown> | undefined {
  if (!request || typeof request !== "object") return undefined;
  const req = request as {
    ip?: unknown;
    headers?: Record<string, unknown>;
    socket?: { remoteAddress?: unknown };
  };
  const agent = req.headers?.["user-agent"];
  const ip = typeof req.ip === "string" ? req.ip : req.socket?.remoteAddress;
  return {
    ip: typeof ip === "string" ? ip : undefined,
    headers: typeof agent === "string" ? { "user-agent": agent } : {},
  };
}

/** A service another plugin provides: each method is a call through core. */
function serviceProxy(id: string): Record<string, unknown> {
  return new Proxy(Object.create(null) as Record<string, unknown>, {
    get(_target, property) {
      if (typeof property !== "string" || property === "then") return undefined;
      if (property === "asUser") {
        return async (userId: string) =>
          serviceProxy(
            (
              (await endpoint.call("services.asUser", [id, userId])) as {
                $svc: string;
              }
            ).$svc,
          );
      }
      return (...args: unknown[]) =>
        endpoint.call("services.call", [id, property, args]);
    },
    has: () => true,
  });
}
