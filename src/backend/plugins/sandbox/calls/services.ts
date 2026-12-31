import {
  type AnyFn,
  SandboxError,
  type SpecialCtx,
  plainObject,
} from "../bridge-values.js";
import { BridgeCore } from "../bridge-core.js";
import { LineBudget } from "../line-budget.js";
import { MAX_FRAME } from "../frames.js";
import { readBodyLimited } from "../../../utils/read-limited.js";

const LOG_LINES_PER_MINUTE = 600;

export function installServiceCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;
  const ctx = bridge.ctx as unknown as SpecialCtx;

  if (typeof ctx.fetch === "function") {
    endpoint.handle("ctx.fetch", async ([url, init]) => {
      // A signal from the child arrives as plain data, not an AbortSignal.
      const { signal: _signal, ...rest } = plainObject(init);
      const response = await ctx.fetch!(String(url), rest);
      const body = new Uint8Array(await readBodyLimited(response, MAX_FRAME));
      const headers: Record<string, string> = {};
      response.headers.forEach((value: string, key: string) => {
        headers[key] = value;
      });
      return {
        status: response.status,
        statusText: response.statusText,
        headers,
        body,
        url: response.url,
      };
    });
  }

  // Service handles resolve their methods when called, so core keeps the
  // handle and the plugin calls methods on it by name.
  endpoint.handle("services.get", ([service, options]) => {
    // One handle per service and options: plugins ask on every request.
    const key = JSON.stringify([String(service), plainObject(options)]);
    const known = bridge.serviceRefs.get(key);
    if (known && bridge.refs.has(known)) return { $svc: known };
    const handle = ctx.services.get(String(service), plainObject(options));
    const id = bridge.addRef("service", handle);
    bridge.serviceRefs.set(key, id);
    return { $svc: id };
  });
  endpoint.handle("services.call", async ([id, method, args]) => {
    const name = String(method);
    if (!/^[A-Za-z_$][\w$]*$/.test(name) || name === "asUser") {
      throw new Error(`Service method ${name} is not available`);
    }
    const handle = bridge.ref<Record<string, AnyFn | undefined>>(id, "service");
    const fn = handle[name];
    if (typeof fn !== "function") {
      throw new SandboxError(
        `The service has no method ${name}`,
        "SERVICE_METHOD_MISSING",
        404,
      );
    }
    return await fn(...(Array.isArray(args) ? args : []));
  });
  endpoint.handle("services.asUser", ([id, userId]) => {
    const key = JSON.stringify(["asUser", String(id), String(userId)]);
    const known = bridge.serviceRefs.get(key);
    if (known && bridge.refs.has(known)) return { $svc: known };
    const handle = bridge.ref<{ asUser: (u: string) => unknown }>(
      id,
      "service",
    );
    const next = bridge.addRef("service", handle.asUser(String(userId)));
    bridge.serviceRefs.set(key, next);
    return { $svc: next };
  });

  endpoint.handle("audit.exportBatches.open", ([filters]) => {
    const iterator = ctx.audit.exportBatches(plainObject(filters));
    return bridge.addRef("iterator", iterator);
  });
  endpoint.handle("audit.exportBatches.next", async ([id]) => {
    const iterator = bridge.ref<AsyncGenerator<unknown>>(id, "iterator");
    const next = await iterator.next();
    if (next.done) bridge.refs.delete(String(id));
    return { done: !!next.done, value: next.done ? undefined : next.value };
  });
  endpoint.handle("audit.exportBatches.close", async ([id]) => {
    const entry = bridge.refs.get(String(id));
    bridge.refs.delete(String(id));
    await (entry?.obj as AsyncGenerator<unknown> | undefined)?.return?.(
      undefined,
    );
    return true;
  });

  const lines = new LineBudget(LOG_LINES_PER_MINUTE, (dropped) =>
    ctx.log.error(`dropped ${dropped} log lines`, undefined),
  );
  endpoint.handle("log", ([level, message]) => {
    if (!lines.take()) return true;
    const text = String(message).slice(0, 4000);
    const write = (ctx.log as Record<string, AnyFn>)[String(level)];
    if (typeof write === "function" && level !== "error") write(text);
    else ctx.log.error(text, undefined);
    return true;
  });
}
