import crypto from "crypto";
import {
  DIAL_ADDRESS_SETTING,
  H264_SETTING,
  TYPED_SERVERS_SETTING,
} from "./engine/worker/remote.js";
import { GATEWAY_SETTING_PREFIX } from "./engine/worker/rdp/gateway/settings.js";
import { ExpiringMap } from "../../utils/expiring-map.js";

interface TokenLogger {
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

/** guacd sends the username as typed, so a DOMAIN\user login is split here. */
function splitDomainUser(username: string, domain: unknown) {
  const slash = username.indexOf("\\");
  return domain || slash < 1
    ? {}
    : { domain: username.slice(0, slash), username: username.slice(slash + 1) };
}

export interface GuacamoleConnectionSettings {
  type?: "rdp" | "vnc" | "telnet" | "rustdesk";
  join?: string;
  readOnly?: boolean;
  guacdHost?: string;
  guacdPort?: number;
  /** Runs in Termix even when an admin picked guacd, so it can be recorded. */
  builtin?: boolean;
  settings: {
    hostname?: string;
    port?: number;
    username?: string;
    password?: string;
    domain?: string;
    width?: number;
    height?: number;
    dpi?: number;
    security?: string;
    "ignore-cert"?: boolean;
    "disable-auth"?: boolean;
    "enable-wallpaper"?: boolean;
    "enable-drive"?: boolean;
    "drive-path"?: string;
    "create-drive-path"?: boolean;
    "swap-red-blue"?: boolean;
    cursor?: string;
    "terminal-type"?: string;
    [key: string]: unknown;
  };
}

export interface TermixGuacMeta {
  termixConnectId: string;
  hostId: number;
  hostName: string;
  ownerUserId: string;
  protocol: "rdp" | "vnc" | "ard" | "telnet" | "rustdesk";
  tabInstanceId: string | null;
}

type TokenOwner = Pick<GuacamoleToken, "userId" | "protocol">;

export interface GuacamoleToken {
  connection: GuacamoleConnectionSettings;
  recording?: GuacamoleRecordingMetadata;
  termixMeta?: TermixGuacMeta;
  /** Who minted it, when no termixMeta says so (Quick Connect). */
  userId?: string;
  /** What it really is, when the connection is plain "vnc" underneath. */
  protocol?: "ard";
  /** When the token stops opening displays, in ms since the epoch. */
  exp?: number;
}

/** A recording guacd writes. The built-in engine records on its own. */
export interface GuacamoleRecordingMetadata {
  /** Null for a Quick Connect. */
  hostId: number | null;
  target: string;
  /** An admin requires it: no recording, no session. */
  required: boolean;
  userId: string;
  protocol: "rdp" | "vnc" | "ard" | "telnet" | "rustdesk";
  path: string;
  /** Directory guacd was told to write into; differs from the backend's view
   * when guacd runs in its own container. */
  guacdPath?: string;
  startedAt: string;
}

/** The one time ticket of someone joining through session sharing. */
export const SHARE_TICKET_SETTING = "termix-share-ticket";
/** "true" starts the owner's session view only. Only ever turned on. */
export const VIEW_ONLY_SETTING = "termix-view-only";

const CIPHER = "aes-256-cbc";
const KEY_LENGTH = 32;

/**
 * How long a token opens a display for. Short, because a token for a saved
 * host carries its password and ends up in the display URL.
 */
export const TOKEN_TTL_MS = 5 * 60 * 1000;

/**
 * Settings the server decides, never the caller: where guacd is, every path
 * guacd writes or reads on its own filesystem, the recording file name, and
 * VNC listen mode, which would open a port on the guacd host. What a
 * recording contains (recording-exclude-output and the like) stays the
 * host's choice.
 */
export function isServerOwnedSetting(key: string): boolean {
  return (
    key.startsWith("guacd") ||
    key.endsWith("-path") ||
    key.startsWith("create-") ||
    key === "recording-name" ||
    key.startsWith("typescript-") ||
    key === "reverse-connect" ||
    key === "listen-timeout" ||
    key.startsWith(GATEWAY_SETTING_PREFIX) ||
    key === DIAL_ADDRESS_SETTING ||
    key === H264_SETTING ||
    key === TYPED_SERVERS_SETTING
  );
}

const silentLogger: TokenLogger = { warn: () => {}, error: () => {} };

/**
 * Encrypts the connection tokens guacamole-lite decrypts. Built in activate;
 * the key is derived from the environment, so a restart keeps it.
 */
export class GuacamoleTokenService {
  private encryptionKey: Buffer;
  private macKey: Buffer;
  /** Hashes of host tokens already used to open a display, with their expiry. */
  private readonly spent = new ExpiringMap<true>(TOKEN_TTL_MS);

  constructor(
    private readonly log: TokenLogger = silentLogger,
    private readonly now: () => number = Date.now,
  ) {
    this.encryptionKey = this.initializeKey();
    this.macKey = crypto
      .createHmac("sha256", this.encryptionKey)
      .update("termix-guacamole-token-mac")
      .digest();
  }

  private initializeKey(): Buffer {
    const existingKey = process.env.GUACAMOLE_ENCRYPTION_KEY;
    if (existingKey) {
      if (existingKey.length === 64 && /^[0-9a-fA-F]+$/.test(existingKey)) {
        return Buffer.from(existingKey, "hex");
      }
      if (existingKey.length === KEY_LENGTH) {
        return Buffer.from(existingKey, "utf8");
      }
    }

    // A token lives for seconds between issue and connect, so a fresh key
    // per boot is enough and nothing is derived from core's own secrets.
    return crypto.randomBytes(KEY_LENGTH);
  }

  getEncryptionKey(): Buffer {
    return this.encryptionKey;
  }

  /**
   * guacamole-lite only knows AES-CBC, which does not notice tampering, so
   * the ciphertext also carries an HMAC that verifyToken checks before
   * guacamole-lite ever sees the token.
   */
  encryptToken(tokenObject: GuacamoleToken): string {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv(CIPHER, this.encryptionKey, iv);

    let encrypted = cipher.update(
      JSON.stringify({ ...tokenObject, exp: this.now() + TOKEN_TTL_MS }),
      "utf8",
      "base64",
    );
    encrypted += cipher.final("base64");

    const data = {
      iv: iv.toString("base64"),
      value: encrypted,
      mac: this.mac(iv.toString("base64"), encrypted),
    };

    return Buffer.from(JSON.stringify(data)).toString("base64");
  }

  private mac(iv: string, value: string): string {
    return crypto
      .createHmac("sha256", this.macKey)
      .update(`${iv}.${value}`)
      .digest("base64");
  }

  /**
   * The token if it is one this server minted, untouched and not expired,
   * else null. The gate in front of guacamole-lite.
   */
  verifyToken(token: string): GuacamoleToken | null {
    let data: { iv?: unknown; value?: unknown; mac?: unknown };
    try {
      data = JSON.parse(Buffer.from(token, "base64").toString("utf8"));
    } catch {
      return null;
    }
    if (
      typeof data?.iv !== "string" ||
      typeof data.value !== "string" ||
      typeof data.mac !== "string"
    ) {
      return null;
    }
    const expected = Buffer.from(this.mac(data.iv, data.value), "base64");
    const given = Buffer.from(data.mac, "base64");
    if (
      expected.length !== given.length ||
      !crypto.timingSafeEqual(expected, given)
    ) {
      return null;
    }
    const decoded = this.decryptToken(token);
    if (!decoded || typeof decoded.exp !== "number") return null;
    return decoded.exp > this.now() ? decoded : null;
  }

  /**
   * verifyToken, but a host token opens one display only: it carries the
   * login, so a copy of the display URL must not open a second session.
   * Join tokens carry no login. One from session sharing holds a ticket that
   * works once, any other stays valid until it expires.
   */
  consumeToken(token: string): GuacamoleToken | null {
    const decoded = this.verifyToken(token);
    if (!decoded || decoded.connection.join) return decoded;
    const now = this.now();
    const id = crypto.createHash("sha256").update(token).digest("base64");
    if (this.spent.get(id, now)) return null;
    this.spent.set(id, true, { ttlMs: (decoded.exp as number) - now, now });
    return decoded;
  }

  decryptToken(token: string): GuacamoleToken | null {
    try {
      const data = JSON.parse(Buffer.from(token, "base64").toString("utf8"));
      const iv = Buffer.from(data.iv, "base64");
      const decipher = crypto.createDecipheriv(CIPHER, this.encryptionKey, iv);

      let decrypted = decipher.update(data.value, "base64", "utf8");
      decrypted += decipher.final("utf8");

      return JSON.parse(decrypted) as GuacamoleToken;
    } catch (error) {
      this.log.error("Failed to decrypt guacamole token", {
        operation: "guac_token_decrypt_error",
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  createRdpToken(
    hostname: string,
    username: string,
    password: string,
    options: Partial<GuacamoleConnectionSettings["settings"]> & {
      guacdHost?: string;
      guacdPort?: number;
    } = {},
    recording?: GuacamoleRecordingMetadata,
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    const { guacdHost, guacdPort, ...settingsOptions } = options;
    const token: GuacamoleToken = {
      connection: {
        type: "rdp",
        ...(guacdHost ? { guacdHost } : {}),
        ...(guacdPort ? { guacdPort } : {}),
        settings: {
          hostname,
          ...(username ? { username } : {}),
          ...(password ? { password } : {}),
          port: 3389,
          "ignore-cert": true,
          ...(!username && !password ? { "disable-auth": true } : {}),
          ...settingsOptions,
          ...splitDomainUser(username, settingsOptions.domain),
        },
      },
      recording,
      termixMeta,
      ...(termixMeta ? {} : owner),
    };
    return this.encryptToken(token);
  }

  createVncToken(
    hostname: string,
    username?: string,
    password?: string,
    options: Partial<GuacamoleConnectionSettings["settings"]> & {
      guacdHost?: string;
      guacdPort?: number;
      builtin?: boolean;
    } = {},
    recording?: GuacamoleRecordingMetadata,
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    const { guacdHost, guacdPort, builtin, ...settingsOptions } = options;
    const token: GuacamoleToken = {
      connection: {
        type: "vnc",
        ...(guacdHost ? { guacdHost } : {}),
        ...(guacdPort ? { guacdPort } : {}),
        ...(builtin ? { builtin } : {}),
        settings: {
          hostname,
          ...(username ? { username } : {}),
          password,
          port: 5900,
          ...settingsOptions,
        },
      },
      recording,
      termixMeta,
      ...(termixMeta ? {} : owner),
    };
    return this.encryptToken(token);
  }

  /**
   * Apple Remote Desktop is RFB with Apple's type-30 login, so guacd gets a
   * plain "vnc" connection. Only termixMeta says it is ARD. A macOS username
   * makes guacd's VNC client do the type-30 exchange itself.
   */
  createArdToken(
    hostname: string,
    username?: string,
    password?: string,
    options: Partial<GuacamoleConnectionSettings["settings"]> & {
      guacdHost?: string;
      guacdPort?: number;
      builtin?: boolean;
    } = {},
    recording?: GuacamoleRecordingMetadata,
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    return this.createVncToken(
      hostname,
      username,
      password,
      { ...options, cursor: options.cursor === "remote" ? "remote" : "local" },
      recording,
      termixMeta,
      owner && { ...owner, protocol: "ard" },
    );
  }

  /** Always for the built-in engine, so nothing here names a guacd. */
  createRustdeskToken(
    settings: GuacamoleConnectionSettings["settings"],
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    return this.encryptToken({
      connection: { type: "rustdesk", settings },
      termixMeta,
      ...(termixMeta ? {} : owner),
    });
  }

  createTelnetToken(
    hostname: string,
    username?: string,
    password?: string,
    options: Partial<GuacamoleConnectionSettings["settings"]> & {
      guacdHost?: string;
      guacdPort?: number;
    } = {},
    recording?: GuacamoleRecordingMetadata,
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    const { guacdHost, guacdPort, ...settingsOptions } = options;
    const token: GuacamoleToken = {
      connection: {
        type: "telnet",
        ...(guacdHost ? { guacdHost } : {}),
        ...(guacdPort ? { guacdPort } : {}),
        settings: {
          hostname,
          username,
          password,
          port: 23,
          ...settingsOptions,
        },
      },
      recording,
      termixMeta,
      ...(termixMeta ? {} : owner),
    };
    return this.encryptToken(token);
  }

  // join tokens never carry recording params - only the primary connection's
  // token should write recording-path/recording-name to guacd.
  createJoinToken(
    guacamoleConnectionId: string,
    readOnly: boolean,
    ticket?: string,
  ): string {
    const token: GuacamoleToken = {
      connection: {
        join: guacamoleConnectionId,
        readOnly,
        // In settings, since guacamole-lite keeps only those for a join.
        settings: ticket ? { [SHARE_TICKET_SETTING]: ticket } : {},
      },
    };
    return this.encryptToken(token);
  }
}
