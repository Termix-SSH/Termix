import { logActivity } from "@/app-api";
import { resolveConnectionOrigin } from "@/api/connection-origin";
import type { ConnectionOrigin } from "@/api/connection-origin";
import type { useConnectionLog } from "@/components/connection/use-connection-log";
import { isElectron } from "@/lib/electron";
import { remoteServerUrl as linkedServerUrl } from "@/plugin-host/desktop";
import {
  getGuacamoleToken,
  getGuacamoleTokenFromHost,
  getRemoteDesktopStatus,
  type SessionChoices,
} from "./guacamole-api";
import type { GatewayAnswers } from "./gateway-question.ts";
import type { GuacamoleHostConfig } from "./host-config.ts";
import { protocolLabel, type Protocol } from "./host-remote";
import { canUseMicrophone } from "./microphone-capture.ts";
import { supportsH264 } from "./rdp-graphics-decoder";
import { supportedRustdeskCodecs } from "./rustdesk-video.ts";
import { loginToSend } from "./use-asked-login.ts";
import type { PromptedLogin } from "./RemoteLoginPrompt.tsx";

export interface SessionTokenRequest {
  /** 0 is a quick-connect host, which has no row. */
  hostId: number;
  hostName: string;
  hostConfig: GuacamoleHostConfig;
  /** The protocol the tab asked for, and the one that will be used. */
  requested?: Protocol;
  protocol: Protocol;
  tabId?: string;
  choices: SessionChoices;
  prompted: PromptedLogin | null;
  rustdeskLogin: { current: { password?: string; code?: string } };
  gatewayAnswers: GatewayAnswers;
  /** True once a newer request replaced this one. */
  stale: () => boolean;
  addLog: ReturnType<typeof useConnectionLog>["addLog"];
  t: (key: string, values?: Record<string, unknown>) => string;
}

/** A session plays the video itself, so it needs a codec both sides know. */
async function rustdeskCodecs(request: SessionTokenRequest): Promise<string> {
  if (request.protocol !== "rustdesk") return "";
  const codecs = await supportedRustdeskCodecs();
  if (!codecs && !request.stale()) {
    throw new Error(
      request.t(
        window.isSecureContext
          ? "remoteDesktop.rustdesk.videoUnsupported"
          : "remoteDesktop.rustdesk.videoNeedsHttps",
      ),
    );
  }
  return codecs;
}

function gatewayFields({
  protocol,
  gatewayAnswers,
  hostConfig,
}: SessionTokenRequest) {
  if (protocol === "rdp") {
    return { ...gatewayAnswers, fields: hostConfig.rdpFields };
  }
  // VNC over TLS asks about a certificate only a page that can answer.
  return protocol === "vnc" || protocol === "ard"
    ? { ...gatewayAnswers }
    : undefined;
}

/**
 * Outside Electron there is only one backend, so the origin is moot and the
 * API layer ignores it; inside, it decides which backend mints the token and
 * therefore has to match the one the session will run on.
 */
async function sessionOrigin({
  hostConfig,
  t,
}: SessionTokenRequest): Promise<ConnectionOrigin> {
  if (!isElectron()) return "local";
  const origin = await resolveConnectionOrigin({
    connectionOrigin: hostConfig.connectionOrigin,
  });
  if (origin !== "remote" || (await linkedServerUrl())) return origin;
  if (hostConfig.connectionOrigin === "remote") {
    throw new Error(t("errors.remoteServerRequired"));
  }
  return "local";
}

/** Asks the server for a session token. Null once the request is stale. */
export async function requestSessionToken(request: SessionTokenRequest) {
  const { hostId, hostConfig, protocol, stale, addLog, t } = request;
  const { password, code } = request.rustdeskLogin.current;
  const codecs = await rustdeskCodecs(request);
  if (stale()) return null;
  const rustdesk =
    protocol === "rustdesk"
      ? { codecs, code, fields: hostConfig.rustdeskFields }
      : undefined;
  // A code works once; the password stays for a reconnect.
  request.rustdeskLogin.current = { password };

  const h264 = protocol === "rdp" && (await supportsH264());
  if (stale()) return null;
  const gateway = gatewayFields(request);

  const origin = await sessionOrigin(request);
  if (stale()) return null;

  const status = await getRemoteDesktopStatus(origin, {
    hostId,
    protocol,
    syncId: hostConfig.syncId,
  });
  if (stale()) return null;
  if (status.enabled === false) {
    throw new Error(t("remoteDesktop.disabled"));
  }

  addLog({
    type: "info",
    stage: "guac_token",
    message: t("remoteDesktop.requestingToken", {
      type: protocolLabel(protocol),
    }),
  });
  let waking = false;
  const wake = {
    stale,
    onWaking: () => {
      if (waking) return;
      waking = true;
      addLog({
        type: "info",
        stage: "wake",
        message: t("connection.stage.waking"),
      });
    },
  };
  // A quick-connect host has nothing to look up, so the token is minted
  // straight from what the user typed.
  const result =
    hostId === 0
      ? await getGuacamoleToken(
          {
            protocol,
            hostname: hostConfig.ip,
            port: hostConfig.port,
            username: hostConfig.username,
            password: password ?? hostConfig.password,
            credentialId: hostConfig.credentialId,
            viewOnly: hostConfig.viewOnly,
            domain: hostConfig.domain,
            ignoreCert: true,
            rustdesk,
            gateway,
            h264,
            microphone: canUseMicrophone(),
          },
          origin,
        )
      : await getGuacamoleTokenFromHost(hostId, origin, {
          protocol: request.requested,
          login: loginToSend(request.prompted, password),
          syncId: hostConfig.syncId,
          tabInstanceId: request.tabId,
          choices: request.choices,
          rustdesk,
          wake,
          gateway,
          h264,
          canAsk: true,
          microphone: canUseMicrophone(),
        });
  if (stale()) return null;
  return { origin, result };
}

/** A quick-connect session is not host activity: there is no host row. */
export function logSessionActivity({
  hostId,
  hostName,
  protocol,
}: Pick<SessionTokenRequest, "hostId" | "hostName" | "protocol">): void {
  if (hostId === 0) return;
  logActivity(protocol, hostId, hostName).catch(() => {});
}
