import { getErrorMessage } from "../utils/error-message.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import type { WebSocket } from "ws";
import { createCurrentHostResolutionRepository } from "../database/repositories/factory.js";
import { sshLogger } from "../logging/logger.js";
import {
  HOST_KEY_MESSAGES,
  hostKeyTrustOnFirstUse,
  type HostKeyRefusalCode,
} from "./host-key-policy.js";

interface HostKeyVerificationData {
  scenario: "new" | "changed";
  ip: string;
  port: number;
  hostname?: string;
  fingerprint: string;
  oldFingerprint?: string;
  keyType: string;
  oldKeyType?: string;
  algorithm: string;
}

interface VerificationResponse {
  action: "accept" | "reject";
  ip?: string;
  port?: number;
  fingerprint?: string;
}

interface HostToVerify {
  /** Null for a quick connect that is not saved. */
  hostId: number | null;
  ip: string;
  port: number;
  /** Where the question about a new or changed key goes. */
  ws?: WebSocket | null;
  userId: string;
  isJumpHost?: boolean;
  preloadedHost?: SavedHostKey | null;
  /** Told why a key was refused, before ssh2 reports its own error. */
  onRefused?: (code: HostKeyRefusalCode, message: string) => void;
}

interface SavedHostKey {
  hostKeyFingerprint: string | null;
  hostKeyType: string | null;
  hostKeyAlgorithm: string | null;
  hostKeyChangedCount: number | null;
  name: string | null;
}

/** The key a server showed, and who is connecting to it. */
interface OfferedKey {
  ip: string;
  port: number;
  userId: string;
  /** Where the user can be asked, null when nobody can. */
  ws: WebSocket | null;
  fingerprint: string;
  keyType: string;
}

/** Yes, no, or no with the reason the caller shows. */
type KeyAnswer = boolean | HostKeyRefusalCode;

const KEY_ALGORITHM = "sha256";

function question(
  { ip, port, fingerprint, keyType }: OfferedKey,
  old?: { fingerprint: string; keyType: string },
  hostname?: string | null,
): HostKeyVerificationData {
  return {
    scenario: old ? "changed" : "new",
    ip,
    port,
    ...(hostname ? { hostname } : {}),
    fingerprint,
    ...(old
      ? { oldFingerprint: old.fingerprint, oldKeyType: old.keyType }
      : {}),
    keyType,
    algorithm: KEY_ALGORITHM,
  };
}

const QUICK_CONNECT_KEY_LIMIT = 1000;

/** Quick Connect keys a user accepted while this server runs, oldest first. */
const quickConnectKeys = new Map<
  string,
  { fingerprint: string; keyType: string }
>();

function quickConnectKeyId(userId: string, ip: string, port: number): string {
  return `${userId}\u0000${ip.toLowerCase()}\u0000${port}`;
}

function rememberQuickConnectKey(
  id: string,
  fingerprint: string,
  keyType: string,
): void {
  quickConnectKeys.delete(id);
  quickConnectKeys.set(id, { fingerprint, keyType });
  while (quickConnectKeys.size > QUICK_CONNECT_KEY_LIMIT) {
    quickConnectKeys.delete(quickConnectKeys.keys().next().value as string);
  }
}

/** Test hook: forgets every remembered Quick Connect key. */
export function forgetQuickConnectKeys(): void {
  quickConnectKeys.clear();
}

const mismatchedKeys = new Set<number>();

export function hasHostKeyMismatch(hostId: number): boolean {
  return mismatchedKeys.has(hostId);
}

/** The stored key was removed or replaced by hand. */
export function clearHostKeyMismatch(hostId: number): void {
  mismatchedKeys.delete(hostId);
}

export class SSHHostKeyVerifier {
  /**
   * Pre-fetches the host record from the database so the verifier callback
   * during SSH key exchange doesn't need to do an async DB query. This keeps
   * the key exchange critical path fast, avoiding LoginGraceTime expiry on
   * the remote server (especially important for jump-host tunneled connections).
   */
  static async preloadHostData(
    hostId: number | null,
  ): Promise<SavedHostKey | null | undefined> {
    if (!hostId) return null;
    try {
      return await createCurrentHostResolutionRepository().findHostKeyVerificationData(
        hostId,
      );
    } catch (error) {
      sshLogger.error("Failed to preload host key verification data", error, {
        operation: "host_key_preload_error",
        hostId,
      });
      return undefined;
    }
  }

  static async createHostVerifier({
    hostId,
    ip,
    port,
    ws = null,
    userId,
    isJumpHost = false,
    preloadedHost,
    onRefused,
  }: HostToVerify): Promise<
    (hostkey: Buffer, verify: (valid: boolean) => void) => void
  > {
    return (hostkey: Buffer, tellSsh: (valid: boolean) => void): void => {
      const verify = (valid: boolean) => {
        try {
          tellSsh(valid);
        } catch (error) {
          // The connection ended while the question was open.
          sshLogger.debug("Host key answer came too late", {
            operation: "host_key_answer_late",
            hostId: hostId ?? undefined,
            error: getErrorMessage(error),
          });
        }
      };
      const offered: OfferedKey = {
        ip,
        port,
        userId,
        ws,
        fingerprint: hostkey.toString("hex"),
        keyType: this.getKeyType(hostkey),
      };
      const answer = hostId
        ? this.checkSavedHost(hostId, offered, isJumpHost, preloadedHost)
        : this.checkQuickConnect(offered);
      answer.then(
        (result) => {
          if (typeof result === "string") {
            try {
              onRefused?.(result, HOST_KEY_MESSAGES[result]);
            } catch {
              // the refusal stands either way
            }
          }
          verify(result === true);
        },
        (error) => {
          sshLogger.error("Error in host key verification", error, {
            operation: "host_key_error",
            hostId: hostId ?? undefined,
            ip,
            port,
            userId,
          });
          verify(false);
        },
      );
    };
  }

  /**
   * An unsaved host (Quick Connect) has no row to keep the key in. The user
   * checks it once, and the server remembers it until it stops. Files has no
   * socket to ask on, so it uses the key a terminal took.
   */
  private static async checkQuickConnect(
    offered: OfferedKey,
  ): Promise<KeyAnswer> {
    const { ip, port, userId, ws, fingerprint, keyType } = offered;
    const id = quickConnectKeyId(userId, ip, port);
    const seen = quickConnectKeys.get(id);
    if (seen?.fingerprint === fingerprint) return true;

    if (ws) {
      const accepted = await this.askUser(ws, question(offered, seen));
      if (accepted) rememberQuickConnectKey(id, fingerprint, keyType);
      sshLogger.info(
        accepted
          ? "Quick connect host key accepted for this session"
          : "Quick connect host key rejected",
        { operation: "host_key_quick_connect", ip, port, fingerprint, userId },
      );
      return accepted;
    }

    // Nobody can check the key and there is nowhere to pin it.
    const trusted = hostKeyTrustOnFirstUse();
    sshLogger.warn(
      trusted
        ? "Unsaved host key trusted for this session (trust on first use)"
        : "Unsaved host key refused, nobody to ask",
      {
        operation: trusted ? "host_key_tofu_session" : "host_key_unverified",
        ip,
        port,
        fingerprint,
        keyType,
        userId,
      },
    );
    return trusted || "HOST_KEY_UNVERIFIED";
  }

  private static async checkSavedHost(
    hostId: number,
    offered: OfferedKey,
    isJumpHost: boolean,
    preloaded: SavedHostKey | null | undefined,
  ): Promise<KeyAnswer> {
    const host =
      preloaded !== undefined
        ? preloaded
        : await createCurrentHostResolutionRepository().findHostKeyVerificationData(
            hostId,
          );
    if (!host) return this.checkMissingHost(hostId, offered);
    if (!host.hostKeyFingerprint) {
      return this.checkFirstKey(hostId, host, offered, isJumpHost);
    }
    if (host.hostKeyFingerprint !== offered.fingerprint) {
      return this.checkChangedKey(hostId, host, offered);
    }

    const { ip, port, userId, fingerprint, keyType } = offered;
    mismatchedKeys.delete(hostId);
    sshLogger.info("Host key verified successfully", {
      operation: "host_key_verified",
      hostId,
      ip,
      port,
      fingerprint,
      keyType,
      userId,
    });
    // Not awaited, so the write doesn't hold up the SSH key exchange.
    createCurrentHostResolutionRepository()
      .touchHostKeyLastVerified(hostId)
      .catch((err) => {
        sshLogger.error("Failed to update hostKeyLastVerified", err, {
          operation: "host_key_update_timestamp",
          hostId,
        });
      });
    return true;
  }

  /**
   * No row means nothing to compare against and nowhere to save the key, so it
   * is never accepted silently (#1397): the user decides when there is a socket
   * to ask on, otherwise it is refused.
   */
  private static async checkMissingHost(
    hostId: number,
    offered: OfferedKey,
  ): Promise<KeyAnswer> {
    const { ip, port, userId, ws, fingerprint } = offered;
    if (!ws) {
      sshLogger.error(
        "Host not found in database during key verification, rejecting",
        { operation: "host_key_no_host", hostId, ip, port, userId },
      );
      return false;
    }
    const accepted = await this.askUser(ws, question(offered));
    sshLogger.warn(
      accepted
        ? "Key for a host missing from the database accepted for this session only"
        : "Key for a host missing from the database rejected",
      { operation: "host_key_no_host", hostId, ip, port, fingerprint, userId },
    );
    return accepted;
  }

  /**
   * With nobody to ask, the first key is only pinned when the admin allows
   * trust on first use.
   */
  private static async checkFirstKey(
    hostId: number,
    host: SavedHostKey,
    offered: OfferedKey,
    isJumpHost: boolean,
  ): Promise<KeyAnswer> {
    const { ip, port, userId, ws, fingerprint, keyType } = offered;
    const details = { hostId, ip, port, fingerprint, keyType, userId };
    mismatchedKeys.delete(hostId);

    if (!ws) {
      if (!hostKeyTrustOnFirstUse()) {
        sshLogger.warn("Host has no saved key and nobody to ask", {
          operation: "host_key_unverified",
          hostId,
          ip,
          port,
          userId,
          isJumpHost,
        });
        return "HOST_KEY_UNVERIFIED";
      }
      await this.storeHostKey(hostId, fingerprint, keyType, null);
      await this.auditFirstUse(hostId, host.name, userId, fingerprint);
      sshLogger.warn("Host key pinned on first use", {
        operation: "host_key_stored",
        ...details,
        isJumpHost,
      });
      return true;
    }

    const accepted = await this.askUser(
      ws,
      question(offered, undefined, host.name),
    );
    if (accepted) {
      await this.storeHostKey(hostId, fingerprint, keyType, userId);
      sshLogger.info("New host key accepted by user and stored", {
        operation: "host_key_stored",
        ...details,
      });
    } else {
      sshLogger.warn("User rejected new host key", {
        operation: "host_key_rejected",
        ...details,
      });
    }
    return accepted;
  }

  private static async checkChangedKey(
    hostId: number,
    host: SavedHostKey,
    offered: OfferedKey,
  ): Promise<KeyAnswer> {
    const { ip, port, userId, ws, fingerprint, keyType } = offered;
    const oldFingerprint = host.hostKeyFingerprint!;
    const changeCount = host.hostKeyChangedCount || 0;

    mismatchedKeys.add(hostId);
    sshLogger.error("Host key mismatch detected - SECURITY WARNING", {
      operation: "host_key_mismatch",
      hostId,
      ip,
      port,
      oldFingerprint,
      newFingerprint: fingerprint,
      oldKeyType: host.hostKeyType,
      newKeyType: keyType,
      userId,
      changeCount,
    });
    pluginEvents.emit(TOPICS.hostKeyChanged, {
      hostId,
      oldFingerprint,
      newFingerprint: fingerprint,
    });

    if (!ws) {
      sshLogger.error(
        "Host key changed, open a terminal to check the new key",
        { operation: "host_key_no_ws_reject", hostId, ip, port, userId },
      );
      return "HOST_KEY_CHANGED";
    }

    const accepted = await this.askUser(
      ws,
      question(
        offered,
        { fingerprint: oldFingerprint, keyType: host.hostKeyType || "unknown" },
        host.name,
      ),
    );
    if (!accepted) {
      sshLogger.error("User rejected changed host key", {
        operation: "host_key_change_rejected",
        hostId,
        ip,
        port,
        userId,
      });
      return false;
    }
    await createCurrentHostResolutionRepository().updateHostKey(
      hostId,
      fingerprint,
      keyType,
      KEY_ALGORITHM,
      changeCount,
      userId,
    );
    pluginEvents.emit(TOPICS.hostKeyUpdated, { hostId });
    mismatchedKeys.delete(hostId);
    sshLogger.warn("Changed host key accepted by user", {
      operation: "host_key_updated",
      hostId,
      ip,
      port,
      oldFingerprint,
      newFingerprint: fingerprint,
      userId,
      changeCount: changeCount + 1,
    });
    return true;
  }

  private static async auditFirstUse(
    hostId: number,
    hostName: string | null,
    userId: string,
    fingerprint: string,
  ): Promise<void> {
    try {
      const audit = await import("../audit/audit-logger.js");
      const username = await audit.getAuditUsername(userId).catch(() => userId);
      await audit.logAudit({
        userId,
        username,
        action: "host_key_trusted_first_use",
        resourceType: "host",
        resourceId: String(hostId),
        resourceName: hostName ?? undefined,
        details: JSON.stringify({ fingerprint }),
        success: true,
      });
    } catch {
      // audit bookkeeping never blocks the connection
    }
  }

  private static async storeHostKey(
    hostId: number,
    fingerprint: string,
    keyType: string,
    trustedBy: string | null,
  ): Promise<void> {
    await createCurrentHostResolutionRepository().storeHostKey(
      hostId,
      fingerprint,
      keyType,
      KEY_ALGORITHM,
      trustedBy,
    );
    // Pollers that stopped on an untrusted key start again.
    pluginEvents.emit(TOPICS.hostKeyUpdated, { hostId });
  }

  /** Asks over the terminal's socket. No answer in time counts as a no. */
  private static askUser(
    ws: WebSocket,
    question: HostKeyVerificationData,
  ): Promise<boolean> {
    const { scenario, ip, port, fingerprint } = question;
    const changed = scenario === "changed";
    const label = `(${scenario} key)`;

    return new Promise<boolean>((resolve) => {
      if (typeof ws.readyState === "number" && ws.readyState !== ws.OPEN) {
        resolve(false);
        return;
      }

      let settled = false;
      const finish = (accepted: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        ws.removeListener("message", messageHandler);
        ws.removeListener("close", closeHandler);
        resolve(accepted);
      };

      const closeHandler = () => {
        sshLogger.warn(
          `WebSocket closed during host key verification ${label}`,
          { operation: "host_key_ws_closed", ip, port },
        );
        finish(false);
      };

      const timeout = setTimeout(
        () => {
          sshLogger.warn(`Host key verification timeout ${label}`, {
            operation: "host_key_timeout",
            ip,
            port,
          });
          finish(false);
        },
        changed ? 120000 : 60000,
      );

      const messageHandler = (data: Buffer) => {
        try {
          const message = JSON.parse(data.toString());
          if (message.type !== "host_key_verification_response") return;
          const response = message.data as VerificationResponse | undefined;
          if (!response) return;
          if (
            (response.fingerprint !== undefined &&
              response.fingerprint !== fingerprint) ||
            (response.ip !== undefined && response.ip !== ip) ||
            (response.port !== undefined && response.port !== port)
          ) {
            return;
          }
          finish(response.action === "accept");
        } catch (error) {
          sshLogger.error(
            "Error parsing host key verification response",
            error,
          );
        }
      };

      ws.on("message", messageHandler);
      ws.once("close", closeHandler);

      try {
        ws.send(
          JSON.stringify({
            type: changed
              ? "host_key_changed"
              : "host_key_verification_required",
            data: question,
          }),
        );
      } catch (error) {
        sshLogger.error(
          `Failed to send host key verification prompt ${label}`,
          error,
          { operation: "host_key_prompt_send_failed", ip, port },
        );
        finish(false);
      }
    });
  }

  private static getKeyType(key: Buffer): string {
    try {
      if (key.length < 4) {
        return "unknown";
      }

      const typeLength = key.readUInt32BE(0);
      if (typeLength > key.length - 4 || typeLength > 256) {
        return "unknown";
      }

      const keyType = key.toString("utf8", 4, 4 + typeLength);

      if (
        (keyType && keyType.startsWith("ssh-")) ||
        keyType.startsWith("ecdsa-")
      ) {
        return keyType;
      }

      return "unknown";
    } catch (error) {
      sshLogger.error("Error parsing SSH key type", error);
      return "unknown";
    }
  }
}
