import { applyCertificateAuth } from "../../hosts/ssh-certs.js";
import type { SshAuthProvider } from "../../hosts/connect/types.js";
import type { SignInSocket } from "../shared/sign-in-socket.js";
import type { AuthSessions } from "./auth-session.js";
import type { OpksshDeps } from "./deps.js";
import type { TokenStore } from "./token-store.js";
import { getErrorMessage } from "../../utils/error-message.js";

const AUTH_TYPE = "opkssh";

const REQUIRED_MESSAGE =
  "OPKSSH authentication required. Please open a Terminal connection to this host first to complete browser-based authentication. Your session will be cached for 24 hours.";

const AUTH_FAILED_PATTERN = /All configured authentication methods failed/i;

/**
 * Hosts with auth type "opkssh" connect with a cached certificate. Without
 * one, the terminal is asked for a browser sign-in ("opkssh_auth_required"),
 * which startInteraction runs. Other transports get REQUIRED_MESSAGE.
 */
export function createOpksshProvider(
  deps: Pick<OpksshDeps, "log">,
  tokens: TokenStore,
  sessions: AuthSessions,
): Omit<SshAuthProvider, "pluginId"> {
  return {
    type: AUTH_TYPE,
    labelKey: "hosts.filterAuthOpkssh",
    descriptionKey: "editor.description",
    needsUserInteraction: true,
    supportsBackground: false,
    interaction: AUTH_TYPE,
    prepare: async (config, host, env) => {
      const certificate = await tokens.get(env.userId, env.hostId);
      if (!certificate) {
        env.log("info", "No valid certificate found, requesting sign-in");
        return {
          status: "interaction-required",
          interaction: AUTH_TYPE,
          message: REQUIRED_MESSAGE,
          flag: "requiresOPKSSHAuth",
        };
      }
      try {
        await applyCertificateAuth(
          config as never,
          env.client,
          {
            privateKey: certificate.privateKey,
            certificate: certificate.sshCert,
          },
          host.username,
        );
      } catch (error) {
        return {
          status: "error",
          code: "failed",
          message: "OPKSSH authentication failed: " + getErrorMessage(error),
        };
      }
      env.log("info", "Using cached SSH certificate");
      return { status: "ready" };
    },
    onAuthFailed: (_host, env, context) => {
      if (!AUTH_FAILED_PATTERN.test(context.error.message)) return undefined;
      deps.log.warn("OPKSSH authentication failed, forgetting the certificate");
      void tokens.remove(env.userId, env.hostId).catch(() => undefined);
      return {
        status: "interaction-required",
        interaction: AUTH_TYPE,
        message:
          "OPKSSH authentication failed or expired. Please authenticate again.",
      };
    },
    startInteraction: async (request) => {
      await sessions.start({
        userId: request.userId,
        hostId: request.hostId,
        socket: request.socket as unknown as SignInSocket,
        requestOrigin: request.requestOrigin,
      });
    },
    cancelInteraction: async (request) => {
      if (request.requestId) {
        await sessions.cancel(request.requestId, request.userId);
      }
    },
  };
}
