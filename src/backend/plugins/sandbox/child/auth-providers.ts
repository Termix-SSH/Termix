/** SSH auth types and login methods a plugin provides. */
import type { Listener } from "../bridge-values.js";
import { type AnyFn, endpoint } from "./process.js";

/** Config values prepare may hand back: plain values and the certificate. */
function returnedConfig(config: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      Buffer.isBuffer(value)
    ) {
      out[key] = value;
    }
  }
  const cert = config.termixCertificate;
  if (cert && typeof cert === "object") out.termixCertificate = { ...cert };
  return out;
}

/**
 * The ssh2 client stays in core, so prepare gets a stand-in client and its
 * config changes go back as data. SDK applyCertificateAuth knows the
 * stand-in and puts the certificate on the config for core.
 */
export function sshAuthProvider(
  provider: Record<string, unknown>,
): Promise<void> {
  const wrapped: Record<string, unknown> = { ...provider };
  const prepare = provider.prepare;
  if (typeof prepare === "function") {
    wrapped.prepare = async (
      config: Record<string, unknown>,
      host: unknown,
      env: Record<string, unknown>,
    ) => {
      const own = { ...config };
      const outcome = await (prepare as AnyFn)(own, host, {
        ...env,
        client: { termixSandboxClient: true },
      });
      return { outcome, config: returnedConfig(own) };
    };
  }
  const start = provider.startInteraction;
  if (typeof start === "function") {
    wrapped.startInteraction = (request: Record<string, unknown>) => {
      const remote = (request.socket ?? {}) as {
        send?: AnyFn;
        onClose?: AnyFn;
      };
      const socket = {
        send: (data: unknown) => {
          void Promise.resolve(remote.send?.(String(data))).catch(() => {});
        },
        on: (event: string, listener: AnyFn) => {
          if (event !== "close") return;
          void Promise.resolve(remote.onClose?.(listener)).catch(() => {});
        },
      };
      return (start as AnyFn)({ ...request, socket });
    };
  }
  return (
    endpoint.call("ctx.auth.registerSshAuthProvider", [
      wrapped,
    ]) as Promise<void>
  ).catch((error: unknown) => {
    endpoint.notify("log", [
      "error",
      `SSH auth type ${String(provider.type)} was not registered: ${
        error instanceof Error ? error.message : String(error)
      }`,
    ]);
  });
}

interface CookieCall {
  name: string;
  value?: string;
  clear?: boolean;
  options?: Record<string, unknown>;
}

/** Cookie options as plain data; Domain is left out (core never sets it). */
function cookieOptions(options: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!options || typeof options !== "object") return out;
  for (const key of ["httpOnly", "secure", "sameSite", "path", "maxAge"]) {
    const value = (options as Record<string, unknown>)[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * A login method's hook as core calls it: a plain request in, the answer
 * plus any cookies it set out. Errors come back as data so the cookies set
 * before them still apply.
 */
function loginHook(fn: AnyFn): Listener {
  return async (plain: Record<string, unknown>, ...rest: unknown[]) => {
    const cookies: CookieCall[] = [];
    const request = {
      ...plain,
      res: {
        cookie: (name: string, value: string, options?: unknown) => {
          cookies.push({
            name: String(name),
            value: String(value),
            options: cookieOptions(options),
          });
        },
        clearCookie: (name: string, options?: unknown) => {
          cookies.push({
            name: String(name),
            clear: true,
            options: cookieOptions(options),
          });
        },
      },
    };
    try {
      const value = await fn(request, ...rest);
      return { value, cookies };
    } catch (error) {
      const e = (error ?? {}) as Record<string, unknown>;
      return {
        error: {
          message: error instanceof Error ? error.message : String(error),
          status: e.status,
          code: e.code,
          returnTo: e.returnTo,
          remainingTime: e.remainingTime,
        },
        cookies,
      };
    }
  };
}

export function loginMethod(method: Record<string, unknown>): Promise<void> {
  const wrapped: Record<string, unknown> = { ...method };
  for (const hook of ["start", "callback", "verify", "options"]) {
    if (typeof method[hook] === "function") {
      wrapped[hook] = loginHook(method[hook] as AnyFn);
    }
  }
  return (
    endpoint.call("ctx.auth.registerLoginMethod", [wrapped]) as Promise<void>
  ).catch((error: unknown) => {
    endpoint.notify("log", [
      "error",
      `Login method ${String(method.id)} was not registered: ${
        error instanceof Error ? error.message : String(error)
      }`,
    ]);
  });
}
