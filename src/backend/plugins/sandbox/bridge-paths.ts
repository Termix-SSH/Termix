/** Which ctx paths a sandboxed plugin gets, and how each one is served. */
import type { AnyFn, CtxObject } from "./bridge-values.js";

/**
 * ctx paths with their own handler below. The generic handler is never
 * registered for them, so a plugin can't reach the raw version.
 */
export const SPECIAL_PATHS = new Set([
  "http.router",
  "http.baseUrl",
  "ws.route",
  "ws.upgrade",
  "rbac.require",
  "db.define",
  "db.client",
  "db.refs",
  "ssh.connect",
  "ssh.withConnection",
  "ssh.jumpChain",
  "ssh.prepare",
  "ssh.openTransport",
  "ssh.transports.provide",
  "hosts.locks.provide",
  "hosts.status.provide",
  "sync.provide", // plugin-id-ok: ctx.sync is a core namespace
  "desktop.local.pluginFetch",
  "desktop.local.fs.openRead",
  "desktop.local.fs.openDownload",
  "desktop.local.pty.spawn",
  "fetch",
  "services.get",
  "audit.exportBatches",
  "auth.registerSshAuthProvider",
  "auth.registerLoginMethod",
  "auth.registerKeyboardInteractiveHandler",
  "auth.completeRedirectLogin",
  "operations.approvals.decide",
  "operations.runs.cancel",
  "operations.runs.undo",
  "process.run",
  "currentActor",
  "disposables.add",
  "schedule.keepAwake",
]);

/** Not available to a sandboxed plugin. None today; kept for the next one. */
const REFUSED_PATHS: ReadonlyMap<string, string> = new Map();
const REFUSED_PREFIXES: string[] = [];

/** Results under these paths have secret fields stripped. */
export const SECRET_SCRUB_PREFIXES = [
  "hosts.",
  "ssh.",
  "credentials.",
  "users.",
];

/** Values on ctx copied to the child once at start. */
export const COPIED_VALUES = ["pluginId", "manifest", "db.dialect"];

export function ctxFunctionPaths(
  ctx: object,
  prefix = "",
  depth = 0,
): string[] {
  const out: string[] = [];
  if (depth > 3) return out;
  for (const key of Object.keys(ctx)) {
    let value: unknown;
    try {
      value = (ctx as CtxObject)[key];
    } catch {
      continue;
    }
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "function") out.push(full);
    else if (value && typeof value === "object" && !Array.isArray(value)) {
      const proto = Object.getPrototypeOf(value);
      if (proto === Object.prototype || proto === null) {
        out.push(...ctxFunctionPaths(value, full, depth + 1));
      }
    }
  }
  return out;
}

/** Methods that write to the live HTTP response. */
const LIVE_RESPONSE = /\.(setCookie|clearCookie)$/;

export function isRefusedPath(dotted: string): string | null {
  const direct = REFUSED_PATHS.get(dotted);
  if (direct) return direct;
  if (LIVE_RESPONSE.test(dotted)) return "needs the live HTTP response";
  if (REFUSED_PREFIXES.some((prefix) => dotted.startsWith(prefix))) {
    return "not available to sandboxed plugins yet";
  }
  return null;
}

export function lookup(
  ctx: object,
  dotted: string,
): { fn: AnyFn; self: unknown } {
  let self: unknown = ctx;
  let value: unknown = ctx;
  for (const part of dotted.split(".")) {
    if (!value || !Object.prototype.hasOwnProperty.call(value, part)) {
      throw new Error(`No such ctx method ${dotted}`);
    }
    self = value;
    value = (value as CtxObject)[part];
  }
  if (typeof value !== "function") throw new Error(`${dotted} is not a method`);
  return { fn: value as AnyFn, self };
}

export function readPath(ctx: object, dotted: string): unknown {
  let value: unknown = ctx;
  for (const part of dotted.split(".")) {
    if (!value || typeof value !== "object") return undefined;
    value = (value as CtxObject)[part];
  }
  return value;
}
