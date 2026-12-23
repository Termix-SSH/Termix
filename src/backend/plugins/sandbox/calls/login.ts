import type { Request } from "express";
import {
  remoteSshAuthProvider,
  SshAuthBridgeError,
} from "../ssh-auth-bridge.js";
import {
  LoginBridgeError,
  remoteKeyboardInteractiveHandler,
  remoteLoginMethod,
} from "../login-bridge.js";
import {
  type AnyFn,
  SandboxError,
  scrubSecrets,
  plainObject,
} from "../bridge-values.js";
import { readPath } from "../bridge-paths.js";
import { pluginCookiePrefix } from "../http-headers.js";
import { BridgeCore } from "../bridge-core.js";
import { requestHeaders, safeBaseUrl } from "./http.js";

export function installLoginCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;

  // SSH auth providers: the client and real config stay here.
  endpoint.handle("ctx.auth.registerSshAuthProvider", async ([raw]) => {
    const register = readPath(bridge.ctx, "auth.registerSshAuthProvider");
    if (typeof register !== "function") {
      throw new SandboxError(
        "ctx.auth.registerSshAuthProvider is not available",
        "SANDBOX_UNSUPPORTED",
        501,
      );
    }
    let provider: unknown;
    try {
      provider = remoteSshAuthProvider(plainObject(raw), {
        visibleHost: async (host) =>
          (await bridge.mayReadCredentials()) ? host : scrubSecrets(host),
        applyCertificate: async (config, client, cert, username) => {
          const { applyCertificateAuth } =
            await import("@termix-ssh/plugin-sdk/ssh-certs");
          await applyCertificateAuth(
            config as never,
            client as never,
            cert,
            username,
          );
        },
      });
    } catch (error) {
      if (error instanceof SshAuthBridgeError) {
        throw new SandboxError(error.message, error.code, 501);
      }
      throw error;
    }
    (register as AnyFn).call(readPath(bridge.ctx, "auth") as object, provider);
    return true;
  });

  // Login methods get a plain copy of the request; cookies come back as
  // data and only the plugin's own are set.
  endpoint.handle("ctx.auth.registerLoginMethod", async ([raw]) => {
    const method = wrapRemote(() =>
      remoteLoginMethod(plainObject(raw), loginDeps(bridge)),
    );
    bridge.callCtx("auth.registerLoginMethod", method);
    return true;
  });

  endpoint.handle(
    "ctx.auth.registerKeyboardInteractiveHandler",
    async ([raw]) => {
      const handler = wrapRemote(() =>
        remoteKeyboardInteractiveHandler(plainObject(raw), loginDeps(bridge)),
      );
      bridge.callCtx("auth.registerKeyboardInteractiveHandler", handler);
      return true;
    },
  );

  // Only from inside one of the plugin's own requests: core finishes the
  // login on that request's live response.
  endpoint.handle(
    "ctx.auth.completeRedirectLogin",
    async ([methodId], token) => {
      const live = token ? bridge.liveRequests.get(token) : undefined;
      if (!live || live.res.headersSent) {
        throw new SandboxError(
          "completeRedirectLogin works only inside one of the plugin's own requests",
          "SANDBOX_UNSUPPORTED",
          400,
        );
      }
      live.handedOff = true;
      await bridge.callCtx(
        "auth.completeRedirectLogin",
        String(methodId),
        live.req,
        live.res,
      );
      return true;
    },
  );
}

function wrapRemote<T>(build: () => T): T {
  try {
    return build();
  } catch (error) {
    if (error instanceof LoginBridgeError) {
      throw new SandboxError(error.message, error.code, 400);
    }
    throw error;
  }
}

function loginDeps(bridge: BridgeCore) {
  const cookiePrefix = pluginCookiePrefix(bridge.pluginId);
  return {
    cookiePrefix,
    headers: (req: Request) => requestHeaders(bridge, req, cookiePrefix),
    baseUrl: (req: Request) => safeBaseUrl(bridge, req),
    visibleHost: async (host: unknown) =>
      (await bridge.mayReadCredentials()) ? host : scrubSecrets(host),
  };
}
