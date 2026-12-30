import crypto from "crypto";
import {
  DIAL_ADDRESS_SETTING,
  H264_SETTING,
  MICROPHONE_SETTING,
  TYPED_SERVERS_SETTING,
} from "./engine/worker/remote.js";
import { GATEWAY_SETTING_PREFIX } from "./engine/worker/rdp/gateway/settings.js";
import { HOST_CHECK_PREFIX } from "./engine/worker/rdp/host-certificate.js";
import { ExpiringMap } from "../../utils/expiring-map.js";
import type { RemoteProtocol } from "./retired-options.js";

interface TokenLogger {
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

/** The engine sends the username as typed, so a DOMAIN\user login is split here. */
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

/** What the person was signed in with when the token was made. */
export interface TokenLogin {
  userId: string;
  sessionId?: string;
  apiKeyId?: string;
}

export interface GuacamoleToken {
  connection: GuacamoleConnectionSettings;
  termixMeta?: TermixGuacMeta;
  /** Who minted it, when no termixMeta says so (Quick Connect). */
  userId?: string;
  /** What it really is, when the connection is plain "vnc" underneath. */
  protocol?: "ard";
  /** The token ends with this login, and so does the display it opens. */
  login?: TokenLogin;
  /** When the token stops opening displays, in ms since the epoch. */
  exp?: number;
}

/** The one time ticket of someone joining through session sharing. */
export const SHARE_TICKET_SETTING = "termix-share-ticket";
/** "true" starts the owner's session view only. Only ever turned on. */
export const VIEW_ONLY_SETTING = "termix-view-only";

const CIPHER = "aes-256-gcm";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/**
 * How long a token opens a display for. Short, because a token for a saved
 * host carries its password and ends up in the display URL.
 */
export const TOKEN_TTL_MS = 5 * 60 * 1000;

/**
 * Settings the server decides, never the caller: paths and recording file
 * names on the server, VNC listen mode, and what the engine is told about
 * addresses the server checked. What a recording contains
 * (recording-exclude-output and the like) stays the host's choice.
 */
export function isServerOwnedSetting(key: string): boolean {
  return (
    key.endsWith("-path") ||
    key.startsWith("create-") ||
    key === "recording-name" ||
    key.startsWith("typescript-") ||
    key === "reverse-connect" ||
    key === "listen-timeout" ||
    key.startsWith(GATEWAY_SETTING_PREFIX) ||
    key.startsWith(HOST_CHECK_PREFIX) ||
    key === DIAL_ADDRESS_SETTING ||
    key === H264_SETTING ||
    key === MICROPHONE_SETTING ||
    key === TYPED_SERVERS_SETTING
  );
}

const ticketOf = (token: GuacamoleToken) =>
  token.connection.settings?.[SHARE_TICKET_SETTING];

const silentLogger: TokenLogger = { warn: () => {}, error: () => {} };

/**
 * Mints and opens the tokens a display connects with. Clients only pass them
 * on. They live for minutes and only this process opens them, so the key is
 * made fresh on each start.
 */
export class GuacamoleTokenService {
  private readonly key = crypto.randomBytes(32);
  /** Hashes of host tokens already used to open a display, with their expiry. */
  private readonly spent = new ExpiringMap<true>(TOKEN_TTL_MS);

  constructor(
    private readonly log: TokenLogger = silentLogger,
    private readonly now: () => number = Date.now,
    private readonly login: () => TokenLogin | undefined = () => undefined,
  ) {}

  encryptToken(tokenObject: GuacamoleToken): string {
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(CIPHER, this.key, iv, {
      authTagLength: TAG_LENGTH,
    });
    const sealed = Buffer.concat([
      iv,
      cipher.update(
        JSON.stringify({
          ...tokenObject,
          // A ticket stands for its share, which is checked on its own.
          login: ticketOf(tokenObject) ? undefined : this.login(),
          exp: this.now() + TOKEN_TTL_MS,
        }),
        "utf8",
      ),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return sealed.toString("base64url");
  }

  /**
   * The token if it is one this server minted, untouched and not expired,
   * else null.
   */
  verifyToken(token: string): GuacamoleToken | null {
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
    const id = crypto
      .createHash("sha256")
      .update(Buffer.from(token, "base64url"))
      .digest("base64");
    if (this.spent.get(id, now)) return null;
    this.spent.set(id, true, { ttlMs: (decoded.exp as number) - now, now });
    return decoded;
  }

  private decryptToken(token: string): GuacamoleToken | null {
    try {
      const sealed = Buffer.from(token, "base64url");
      if (sealed.length <= IV_LENGTH + TAG_LENGTH) return null;
      const decipher = crypto.createDecipheriv(
        CIPHER,
        this.key,
        sealed.subarray(0, IV_LENGTH),
        { authTagLength: TAG_LENGTH },
      );
      decipher.setAuthTag(sealed.subarray(-TAG_LENGTH));
      const text = Buffer.concat([
        decipher.update(sealed.subarray(IV_LENGTH, -TAG_LENGTH)),
        decipher.final(),
      ]).toString("utf8");
      return JSON.parse(text) as GuacamoleToken;
    } catch {
      this.log.warn("Refused a remote desktop token this server did not make", {
        operation: "guac_token_decrypt_error",
      });
      return null;
    }
  }

  createRdpToken(
    hostname: string,
    username: string,
    password: string,
    options: Partial<GuacamoleConnectionSettings["settings"]> = {},
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    const token: GuacamoleToken = {
      connection: {
        type: "rdp",
        settings: {
          hostname,
          ...(username ? { username } : {}),
          ...(password ? { password } : {}),
          port: 3389,
          "ignore-cert": true,
          ...(!username && !password ? { "disable-auth": true } : {}),
          ...options,
          ...splitDomainUser(username, options.domain),
        },
      },
      termixMeta,
      ...(termixMeta ? {} : owner),
    };
    return this.encryptToken(token);
  }

  createVncToken(
    hostname: string,
    username?: string,
    password?: string,
    options: Partial<GuacamoleConnectionSettings["settings"]> = {},
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    const token: GuacamoleToken = {
      connection: {
        type: "vnc",
        settings: {
          hostname,
          ...(username ? { username } : {}),
          password,
          port: 5900,
          ...options,
        },
      },
      termixMeta,
      ...(termixMeta ? {} : owner),
    };
    return this.encryptToken(token);
  }

  /**
   * Apple Remote Desktop is RFB with Apple's type-30 login, so the engine gets
   * a plain "vnc" connection. Only termixMeta says it is ARD. A macOS username
   * makes the VNC client do the type-30 exchange.
   */
  createArdToken(
    hostname: string,
    username?: string,
    password?: string,
    options: Partial<GuacamoleConnectionSettings["settings"]> = {},
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    return this.createVncToken(
      hostname,
      username,
      password,
      { ...options, cursor: options.cursor === "remote" ? "remote" : "local" },
      termixMeta,
      owner && { ...owner, protocol: "ard" },
    );
  }

  /** A token for any protocol that dials an address with a login. */
  createLoginToken(
    protocol: Exclude<RemoteProtocol, "rustdesk">,
    login: { hostname: string; username: string; password: string },
    options: Partial<GuacamoleConnectionSettings["settings"]>,
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    const { hostname, username, password } = login;
    const make = {
      rdp: this.createRdpToken,
      vnc: this.createVncToken,
      ard: this.createArdToken,
      telnet: this.createTelnetToken,
    }[protocol];
    return make.call(
      this,
      hostname,
      username,
      password,
      options,
      termixMeta,
      owner,
    );
  }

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
    options: Partial<GuacamoleConnectionSettings["settings"]> = {},
    termixMeta?: TermixGuacMeta,
    owner?: TokenOwner,
  ): string {
    const token: GuacamoleToken = {
      connection: {
        type: "telnet",
        settings: {
          hostname,
          username,
          password,
          port: 23,
          ...options,
        },
      },
      termixMeta,
      ...(termixMeta ? {} : owner),
    };
    return this.encryptToken(token);
  }

  createJoinToken(
    guacamoleConnectionId: string,
    readOnly: boolean,
    ticket?: string,
  ): string {
    const token: GuacamoleToken = {
      connection: {
        join: guacamoleConnectionId,
        readOnly,
        settings: ticket ? { [SHARE_TICKET_SETTING]: ticket } : {},
      },
    };
    return this.encryptToken(token);
  }
}
