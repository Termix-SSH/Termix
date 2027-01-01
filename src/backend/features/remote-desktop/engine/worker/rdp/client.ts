import net from "node:net";
import tls from "node:tls";
import crypto from "node:crypto";
import type { Duplex } from "node:stream";
import { SERVER_AUDIO } from "../../../../../../types/rdp-sound.js";
import { Status, encode } from "../../protocol.js";
import type { RdpClient as WasmRdpClient } from "../../wasm/engine.js";
import type { PixelSource } from "../display.js";
import { blobInstructions } from "../output.js";
import { screenTooLarge } from "../limits.js";
import {
  dialHost,
  H264_SETTING,
  KEEP_ALIVE_MS,
  MICROPHONE_SETTING,
  type RemoteClient,
  type RemoteHost,
} from "../remote.js";
import { type Settings } from "../settings.js";
import { Keyboard, type Locks } from "./keyboard.js";
import { DEFAULT_LAYOUT } from "./layouts.js";
import { DriveCallbacks } from "./drive.js";
import { kerberosRequest } from "./kdc.js";
import { PrintSpool } from "./print.js";
import { normalizeKdcUrl } from "./kdc-url.js";
import { gatewayOptions } from "./gateway/options.js";
import { connectGateway } from "./gateway/tunnel.js";
import {
  GatewayQuestionError,
  type GatewayQuestion,
} from "./gateway/certificate.js";
import {
  startCertificateTls,
  TLS_NODE_SETTING,
  type PeerCertificate,
} from "../node-tls.js";
import { GatewayError } from "./gateway/packets.js";
import { HOST_CAN_ASK, hostCheck } from "./host-certificate.js";
import { RdpClipboard, type ClipboardRequest } from "./clipboard.js";
import {
  MAX_MONITORS,
  monitorBounds,
  MONITORS_ARGUMENT,
  parseMonitors,
  type RdpMonitor,
} from "./monitors.js";

/** Graphics commands for the browser, see rdp-graphics.ts there. */
const GRAPHICS_MIMETYPE = "video/x-termix-rdp-graphics";
/** Sound that waits longer than this comes too late, so it is dropped. */
const MICROPHONE_BACKLOG = 64 * 1024;
/** How long the server may take to start its graphics over. */
const SWITCH_MS = 4000;
/** How long the server may take to show the monitors. xrdp can need six. */
const LAYOUT_MS = 8000;
/** How long the server may say nothing before the desktop is there. */
export const ANSWER_MS = 60_000;

type RdpEvent =
  | { k: "send"; data: Uint8Array }
  | { k: "tls" }
  | {
      k: "redirect";
      address: string;
      fqdn: string;
      loadBalanceInfo: string;
      username: string;
      domain: string;
      password: string;
      redirectionGuid: Uint8Array;
      passwordCookie: Uint8Array;
    }
  | { k: "connected"; w: number; h: number }
  | { k: "resize"; w: number; h: number }
  | { k: "graphics"; h264: boolean; version: number }
  | { k: "graphicsStuck" }
  | { k: "video"; data: Uint8Array; frame?: number }
  | { k: "dirty"; x: number; y: number; w: number; h: number }
  | {
      k: "pointer";
      w: number;
      h: number;
      hx: number;
      hy: number;
      data: Uint8Array;
    }
  | { k: "pointerDefault" }
  | { k: "pointerHidden" }
  | { k: "pointerPosition"; x: number; y: number }
  | { k: "clipboard"; text: string }
  | { k: "clipGone" }
  | { k: "clipPicture"; png: Uint8Array }
  | { k: "clipFiles"; files: unknown[]; lock?: number }
  | { k: "clipData"; id: number; data?: Uint8Array }
  | ClipboardRequest
  | { k: "clipLock"; id: number }
  | { k: "clipUnlock"; id: number }
  | { k: "audio"; rate: number; channels: number; data: Uint8Array }
  | { k: "microphone"; rate: number; channels?: number }
  | { k: "logon" }
  | { k: "log"; message: string }
  | { k: "debug"; message: string }
  | { k: "terminated"; reason: string }
  | { k: "error"; kind: string; message: string };

/** The key bytes CredSSP binds to: the subjectPublicKey BIT STRING of the SPKI. */
export function subjectPublicKey(spki: Buffer): Buffer {
  let pos = 0;
  const header = () => {
    const tag = spki[pos++];
    let length = spki[pos++];
    if (length & 0x80) {
      const bytes = length & 0x7f;
      length = 0;
      for (let i = 0; i < bytes; i++) length = (length << 8) | spki[pos++];
    }
    return { tag, length };
  };
  const outer = header();
  if (outer.tag !== 0x30) throw new Error("Bad certificate key");
  const algorithm = header();
  pos += algorithm.length;
  const bits = header();
  if (bits.tag !== 0x03) throw new Error("Bad certificate key");
  // Skip the unused-bits byte.
  return spki.subarray(pos + 1, pos + bits.length);
}

/** Pixels per inch to the scale factor RDP wants, in percent. */
type DisplaySize = { width: number; height: number; dpi: number };

const RDP_MIN_DIMENSION = 200;
const RDP_MAX_DIMENSION = 8192;

/**
 * Clamps RDP monitor dimensions to the MS-RDPBCGR / MS-RDPEDISP bounds
 * (200..8192) and rounds width down to an even number (required by servers
 * such as GNOME Remote Desktop).
 */
function clampRdpSize(
  width: number,
  height: number,
): { width: number; height: number } {
  const w = Math.max(
    RDP_MIN_DIMENSION,
    Math.min(RDP_MAX_DIMENSION, Math.round(width)),
  );
  const h = Math.max(
    RDP_MIN_DIMENSION,
    Math.min(RDP_MAX_DIMENSION, Math.round(height)),
  );
  return { width: w & ~1, height: h };
}

/** The size to ask for, or null when nothing changes. A dpi of 0 keeps the current one. */
export function nextSize(
  current: DisplaySize,
  width: number,
  height: number,
  dpi: number,
): DisplaySize | null {
  if (width < RDP_MIN_DIMENSION || height < RDP_MIN_DIMENSION) return null;
  const clamped = clampRdpSize(width, height);
  const next = { ...clamped, dpi: dpi || current.dpi };
  if (
    next.width === current.width &&
    next.height === current.height &&
    next.dpi === current.dpi
  )
    return null;
  return next;
}

export function scaleFromDpi(dpi: number): number {
  if (!dpi || dpi <= 96) return 100;
  return Math.min(500, Math.round((dpi * 100) / 96));
}

function on(s: Settings, name: string, fallback: boolean): boolean {
  return s.bool(name, fallback);
}

interface RedirectTarget {
  host: string;
  port: number;
  loadBalanceInfo: string;
  username: string;
  domain: string;
  password: string;
  /** With a cookie, the hop logs on with RDSTLS instead of NLA. */
  redirectionGuid: number[];
  passwordCookie: number[];
}

const MAX_REDIRECTS = 3;
/**
 * Node's OpenSSL refuses TLS 1.0 and 1.1. Older Windows Servers only speak those, so they
 * reset the connection (Plugin-Remote-Desktop#76).
 */
export const LEGACY_TLS = {
  minVersion: "TLSv1",
  ciphers: "DEFAULT:@SECLEVEL=0",
} as const;

/**
 * Once, when the handshake broke off before any certificate check. BoringSSL
 * has no security levels: it allowed the old versions the first time.
 */
export function retryWithLegacyTls(
  error: Error & { code?: string },
  alreadyTried: boolean,
  hasLevels = !process.versions.electron,
): boolean {
  if (alreadyTried || !hasLevels) return false;
  return (
    error.code === "ECONNRESET" ||
    /ECONNRESET|unsupported protocol|no protocols available|wrong version number|handshake failure|tlsv1 alert protocol version/i.test(
      error.message,
    )
  );
}

/** How long keys wait after a clipboard update, so Ctrl+V pastes the new text. */
export const CLIPBOARD_KEY_HOLD_MS = 250;

function privateJump(address: string): boolean {
  return (
    /^(127\.|169\.254\.|0\.)/.test(address) ||
    address === "::1" ||
    /^fe80:/i.test(address) ||
    address.toLowerCase() === "localhost"
  );
}

/** Where a Server Redirection PDU sends us, or null when it is not safe. */
export function redirectTarget(
  event: {
    address: string;
    fqdn: string;
    loadBalanceInfo: string;
    username: string;
    domain: string;
    password: string;
    redirectionGuid?: Uint8Array;
    passwordCookie?: Uint8Array;
  },
  host: string,
  port: number,
  hops: number,
): RedirectTarget | null {
  if (hops >= MAX_REDIRECTS) return null;
  // The address is the direct way; the name only when none was sent.
  const wanted = (event.address || event.fqdn || host).trim();
  if (!wanted || /[\s/]/.test(wanted)) return null;
  // A server may not bounce us to this machine or its link local range.
  if (wanted !== host && privateJump(wanted) && !privateJump(host)) return null;
  // The X.224 request carries the token as the server sent it, prefix and
  // all ("Cookie: msts=..." from GNOME and Windows, "tsv://..." from a
  // broker). The engine adds the closing CRLF.
  const token = event.loadBalanceInfo.replace(/(?<![\r\n])[\r\n]+$/, "");
  return {
    host: wanted,
    port,
    loadBalanceInfo: token,
    username: event.username,
    domain: event.domain,
    password: event.password,
    redirectionGuid: [...(event.redirectionGuid ?? [])],
    passwordCookie: [...(event.passwordCookie ?? [])],
  };
}

/** 8 bit color is not in IronRDP, and old hosts still have it. */
const MIN_COLOR_DEPTH = 15;

/** Guacamole's RDP parameters to the engine's config. */
export function rdpConfig(s: Settings, layoutId: number, drive: boolean) {
  const timezone = s.get("timezone");
  const depth = s.int("color-depth", 32);
  const { width, height } = clampRdpSize(
    s.int("width", 1280),
    s.int("height", 720),
  );
  return {
    host: s.get("hostname"),
    username: s.get("username"),
    password: s.get("password"),
    domain: s.get("domain"),
    width,
    height,
    scale: scaleFromDpi(s.int("dpi", 96)),
    security: s.get("security", "any"),
    colorDepth: depth < MIN_COLOR_DEPTH ? 16 : depth,
    clientName: s.get("client-name", "Termix"),
    keyboardLayout: layoutId,
    wallpaper: on(s, "enable-wallpaper", false),
    theming: on(s, "enable-theming", false),
    fontSmoothing: on(s, "enable-font-smoothing", false),
    fullWindowDrag: on(s, "enable-full-window-drag", false),
    desktopComposition: on(s, "enable-desktop-composition", false),
    menuAnimations: on(s, "enable-menu-animations", false),
    audio: !on(s, "disable-audio", false),
    serverAudio: on(s, SERVER_AUDIO, false),
    microphone: on(s, MICROPHONE_SETTING, false) && !on(s, "read-only", false),
    clipboard: !(on(s, "disable-copy", false) && on(s, "disable-paste", false)),
    driveName: drive ? s.get("drive-name", "Shared Drive") : null,
    // Prints arrive as downloads.
    printerName:
      on(s, "enable-printing", false) && !on(s, "disable-download", false)
        ? s.get("printer-name", "Termix Printer")
        : null,
    printerDriver: s.get("printer-driver") || null,
    displayControl:
      s.get("resize-method", "display-update") === "display-update",
    initialProgram: s.get("initial-program"),
    workDir: s.get("client-dir"),
    loadBalanceInfo: s.get("load-balance-info"),
    timezoneBias: timezoneBias(timezone),
    timezoneName: timezone,
    kdcUrl: normalizeKdcUrl(s.get("kdc-url")),
    preconnectionId: s.has("preconnection-id")
      ? s.int("preconnection-id", 0)
      : null,
    preconnectionBlob: s.get("preconnection-blob"),
    vmconnect: s.get("security") === "vmconnect",
    console: on(s, "console", false),
    remoteApp: s.get("remote-app"),
    remoteAppDir: s.get("remote-app-dir"),
    remoteAppArgs: s.get("remote-app-args"),
    lossy: !on(s, "force-lossless", false),
    monitors: [] as RdpMonitor[],
    h264: s.has(H264_SETTING) && !on(s, "force-lossless", false),
    plain: false,
  };
}

/** Minutes west of UTC for an IANA zone, as Windows wants it. */
export function timezoneBias(zone: string, now = new Date()): number {
  if (!zone) return 0;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(now);
    const get = (type: string) =>
      Number(parts.find((p) => p.type === type)?.value);
    const local = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour"),
      get("minute"),
    );
    const utc = Math.floor(now.getTime() / 60000) * 60000;
    return Math.round((utc - local) / 60000);
  } catch {
    return 0;
  }
}

/** STATUS_PASSWORD_EXPIRED and STATUS_PASSWORD_MUST_CHANGE. */
const PASSWORD_EXPIRED = /0xc0000071|0xc0000224/i;
/** STATUS_ACCOUNT_LOCKED_OUT and STATUS_ACCOUNT_DISABLED. */
const ACCOUNT_BLOCKED = /0xc0000234|0xc0000072/i;

/** The engine calls every refused login "auth", its text holds the reason. */
function errorKind(kind: string, message: string): string {
  if (kind !== "auth") return kind;
  if (PASSWORD_EXPIRED.test(message)) return "expired";
  return ACCOUNT_BLOCKED.test(message) ? "blocked" : kind;
}

const KIND_STATUS: Record<string, [string, number]> = {
  auth: ["Authentication failed", Status.CLIENT_UNAUTHORIZED],
  expired: ["The password has expired", Status.CLIENT_UNAUTHORIZED],
  blocked: ["The account is locked or turned off", Status.CLIENT_UNAUTHORIZED],
  remoteapp: [
    "The server could not start the program",
    Status.RESOURCE_NOT_FOUND,
  ],
  negotiation: [
    "The server refused the security settings",
    Status.UPSTREAM_ERROR,
  ],
  protocol: [
    "The RDP server sent something the engine could not handle",
    Status.UPSTREAM_ERROR,
  ],
};

/**
 * RDP through the WASM client. The worker owns the TCP and TLS sockets and
 * shuttles bytes; the WASM side runs the protocol and keeps the framebuffer.
 */
export class RdpClient implements RemoteClient, PixelSource {
  private rdp: WasmRdpClient | null = null;
  /** The TCP socket, or the tunnel through an RD Gateway. */
  private raw: Duplex | null = null;
  private socket: Duplex | null = null;
  private gateway: AbortController | null = null;
  private keyboard: Keyboard;
  private drive: DriveCallbacks | null = null;
  private readonly prints = new PrintSpool(
    (name, mimetype, source) => this.host.sendFile(name, mimetype, source),
    (reason) => this.host.log("warn", "A print job was dropped", { reason }),
  );
  private timer: NodeJS.Timeout | null = null;
  private resizeTimer: NodeJS.Timeout | null = null;
  /** Keys that wait for the server to take a new clipboard. */
  private heldKeys: Array<[number, boolean]> | null = null;
  private holdTimer: NodeJS.Timeout | null = null;
  private connected = false;
  private stopped = false;
  private answerTimer: NodeJS.Timeout | null = null;
  private redirect: RedirectTarget | null = null;
  private hops = 0;
  /** Set after a certificate without the Digital Signature use was refused. */
  private nodeTls = false;
  /** Set after an old server broke off the handshake. */
  private legacyTls = false;
  private size = { width: 0, height: 0, dpi: 96 };
  /** The owner's browser can draw the picture itself. */
  private h264Allowed = false;
  /** Someone else needs the picture too, so it is drawn here. */
  private needed = false;
  /** What the server was last asked for, and what it does. */
  private h264Asked = false;
  private h264 = false;
  private graphicsUp = false;
  /** False from a switch to the first pixels drawn here. */
  private painted = true;
  private videoStream: number | null = null;
  private switchTimer: NodeJS.Timeout | null = null;
  /** More than one when the owner's page opened windows for them. */
  private monitors: RdpMonitor[] = [];
  private layoutTimer: NodeJS.Timeout | null = null;
  readonly clipboardPeer: RdpClipboard;
  readonly maxMonitors: number;
  width = 0;
  height = 0;

  constructor(private readonly host: RemoteHost) {
    // A RemoteApp has windows of its own instead of a desktop.
    this.maxMonitors = host.settings.has("remote-app") ? 1 : MAX_MONITORS;
    this.clipboardPeer = new RdpClipboard(
      () => (this.connected ? this.rdp : null),
      () => this.pump(),
      () => this.holdKeys(),
      host,
    );
    this.keyboard = new Keyboard(
      host.settings.get("server-layout", DEFAULT_LAYOUT),
    );
  }

  start(): void {
    const s = this.host.settings;
    const initial = clampRdpSize(s.int("width", 1280), s.int("height", 720));
    this.size = {
      ...initial,
      dpi: s.int("dpi", 96),
    };
    if (this.host.drive && s.bool("enable-drive")) {
      this.drive = new DriveCallbacks(
        this.host.drive,
        s.bool("disable-download")
          ? null
          : (name, source) =>
              this.host.sendFile(name, "application/octet-stream", source),
      );
    }
    this.h264Allowed = rdpConfig(s, 0, false).h264;
    this.connect();
    this.timer = setInterval(() => {
      if (!this.rdp || !this.connected) return;
      this.rdp.tick();
      this.pump();
    }, 100);
  }

  private connect(): void {
    const s = this.host.settings;
    const config = rdpConfig(s, this.keyboard.layoutId, !!this.drive);
    const target = this.redirect;
    if (target) {
      config.host = target.host;
      config.loadBalanceInfo = target.loadBalanceInfo;
      if (target.username) config.username = target.username;
      if (target.domain) config.domain = target.domain;
      if (target.password) config.password = target.password;
      Object.assign(config, {
        redirectionGuid: target.redirectionGuid,
        passwordCookie: target.passwordCookie,
      });
    }
    config.width = this.size.width;
    config.height = this.size.height;
    config.scale = scaleFromDpi(this.size.dpi);
    config.monitors = this.monitors;
    config.plain = !this.wantsH264;
    this.h264Asked = this.wantsH264;
    this.graphicsUp = false;
    const callbacks = {
      network: kerberosRequest,
      ...this.prints.host(),
      ...(this.drive?.host() ?? {}),
    };
    this.rdp = new this.host.wasm.RdpClient(JSON.stringify(config), callbacks);

    const to = {
      host: target?.host ?? dialHost(s),
      port: target?.port ?? s.int("port", 3389),
    };
    if (s.has("gateway-hostname")) {
      void this.connectThroughGateway({
        ...to,
        // The gateway looks the name up, not Termix.
        host: target?.host ?? s.get("hostname"),
      });
      return;
    }
    const raw = net.connect(to);
    raw.setNoDelay(true);
    this.raw = raw;
    this.socket = raw;
    let reached = false;
    raw.setTimeout(15000, () => {
      if (!reached)
        raw.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    });
    raw.once("connect", () => {
      reached = true;
      raw.setTimeout(0);
      raw.setKeepAlive(true, KEEP_ALIVE_MS);
      this.begin();
    });
    raw.on("data", this.onPlainData);
    raw.on("error", (error: NodeJS.ErrnoException) => {
      if (raw === this.raw) this.socketError(error, reached);
    });
    raw.on("close", () => this.socketClosed(raw));
  }

  private async connectThroughGateway(target: {
    host: string;
    port: number;
  }): Promise<void> {
    const attempt = new AbortController();
    this.gateway = attempt;
    try {
      const raw = await connectGateway(
        gatewayOptions(this.host, target),
        attempt.signal,
      );
      if (attempt.signal.aborted) {
        raw.destroy();
        return;
      }
      this.raw = raw;
      this.socket = raw;
      raw.on("data", this.onPlainData);
      raw.on("error", (error: Error) => {
        if (this.stopped || attempt.signal.aborted) return;
        if (error instanceof GatewayError)
          this.host.fail(error.message, error.status);
        else this.socketError(error, true);
      });
      raw.on("close", () => this.socketClosed(raw));
      this.begin();
    } catch (error) {
      if (this.stopped || attempt.signal.aborted) return;
      if (error instanceof GatewayQuestionError) this.host.ask(error.question);
      if (error instanceof GatewayError) {
        this.host.fail(error.message, error.status);
        return;
      }
      this.host.log("warn", "RD Gateway error", {
        error: (error as Error).message,
      });
      this.host.fail("The RD Gateway connection failed", Status.UPSTREAM_ERROR);
    }
  }

  /** The way to the server is open, so the protocol can start. */
  private begin(): void {
    this.answerTimer = setTimeout(() => {
      this.host.fail("The RDP server did not answer", Status.UPSTREAM_TIMEOUT);
    }, ANSWER_MS);
    this.rdp?.start();
    this.pump();
  }

  private answered(): void {
    if (this.answerTimer) clearTimeout(this.answerTimer);
    this.answerTimer = null;
  }

  private readonly onPlainData = (chunk: Buffer) => {
    if (this.socket !== this.raw) return;
    this.feed(chunk);
  };

  private feed(chunk: Buffer): void {
    if (!this.rdp) return;
    this.answerTimer?.refresh();
    this.rdp.feed(chunk);
    this.pump();
  }

  private socketError(error: NodeJS.ErrnoException, reached: boolean): void {
    if (this.stopped) return;
    if (!reached) {
      const timeout = error.code === "ETIMEDOUT";
      this.host.fail(
        timeout
          ? "The RDP server did not answer"
          : "Could not reach the RDP server",
        timeout ? Status.UPSTREAM_TIMEOUT : Status.UPSTREAM_NOT_FOUND,
      );
      return;
    }
    this.host.log("warn", "RDP socket error", { error: error.message });
  }

  private socketClosed(raw: Duplex): void {
    if (this.stopped || raw !== this.raw) return;
    if (this.connected) this.host.closed();
    else
      this.host.fail(
        "The RDP server closed the connection",
        Status.UPSTREAM_ERROR,
      );
  }

  private upgradeTls(): void {
    const raw = this.raw;
    if (!raw) return;
    const check = hostCheck(this.host.settings, this.redirect?.host);
    const { name: hostname, strict } = check;
    raw.off("data", this.onPlainData);
    const options = {
      rejectUnauthorized: strict,
      host: hostname,
      ...(net.isIP(hostname) ? {} : { servername: hostname }),
      // RDP servers often only offer old TLS versions.
      minVersion: "TLSv1",
      ...(this.legacyTls || this.nodeTls ? LEGACY_TLS : {}),
    } as const;
    const secured = (peer: PeerCertificate) => {
      if (raw !== this.raw) return;
      let key: Buffer;
      try {
        const cert = new crypto.X509Certificate(peer.raw);
        const question = check.question(peer, cert);
        if (question) {
          this.refuseCertificate(question);
          return;
        }
        const spki = cert.publicKey.export({ type: "spki", format: "der" });
        key = subjectPublicKey(spki);
      } catch (error) {
        this.host.fail(
          `Could not read the server certificate: ${(error as Error).message}`,
          Status.UPSTREAM_ERROR,
        );
        return;
      }
      secure.on("data", (chunk: Buffer) => this.feed(chunk));
      this.rdp?.tls_done(key);
      this.pump();
    };
    const secure = this.nodeTls
      ? startCertificateTls(raw, this.tlsNode(), options, secured)
      : this.tlsHere(raw, options, secured);
    this.socket = secure;
    secure.on("error", (error: Error) => {
      if (!this.stopped && raw === this.raw) this.tlsError(error, strict);
    });
  }

  private tlsHere(
    raw: Duplex,
    options: tls.ConnectionOptions,
    secured: (peer: PeerCertificate) => void,
  ): tls.TLSSocket {
    const secure = tls.connect({ socket: raw, ...options });
    return secure.once("secureConnect", () =>
      secured({
        raw: secure.getPeerX509Certificate()?.raw ?? Buffer.alloc(0),
        authorized: secure.authorized,
        authorizationError: String(secure.authorizationError ?? ""),
      }),
    );
  }

  private tlsNode(): string {
    return this.host.settings.get(TLS_NODE_SETTING);
  }

  private tlsError(error: Error, strict: boolean): void {
    if (this.connected) {
      this.host.log("warn", "RDP socket error", { error: error.message });
      return;
    }
    // Windows makes its own RDP certificates without the Digital Signature
    // use. BoringSSL refuses those, OpenSSL doesn't.
    if (
      !strict &&
      !this.nodeTls &&
      this.tlsNode() &&
      /KEY_USAGE_BIT_INCORRECT/.test(error.message)
    ) {
      this.nodeTls = true;
      this.reconnect();
      return;
    }
    if (retryWithLegacyTls(error, this.legacyTls)) {
      this.legacyTls = true;
      this.host.log(
        "warn",
        `TLS handshake failed (${error.message}), retrying with older TLS versions`,
      );
      this.reconnect();
      return;
    }
    let message = `TLS failed: ${error.message}`;
    if (strict)
      message = /KEY_USAGE_BIT_INCORRECT/.test(error.message)
        ? "The server certificate is not made for signing. Turn on Ignore certificate errors for this host, or make a new RDP certificate on the server"
        : // Node adds a tip for its own command line after a semicolon.
          `The server certificate was refused: ${error.message.split(";")[0]}`;
    this.host.fail(message, Status.UPSTREAM_ERROR);
  }

  /** Nothing was sent to the host yet, so no login has left. */
  private refuseCertificate(question: GatewayQuestion): void {
    if (this.host.settings.bool(HOST_CAN_ASK)) this.host.ask(question);
    this.host.fail(
      "The server certificate is not the one that was trusted, or nobody vouches for it",
      Status.UPSTREAM_ERROR,
    );
  }

  private write(data: Uint8Array): void {
    this.socket?.write(data);
  }

  private pump(): void {
    const rdp = this.rdp;
    if (!rdp) return;
    const events = rdp.take_events() as RdpEvent[];
    for (const event of events) {
      if (this.rdp !== rdp) return;
      this.handle(event);
    }
  }

  private refuseScreen(width: number, height: number): boolean {
    if (!screenTooLarge(width, height)) return false;
    this.host.fail(
      "The RDP server sent a screen size that is too large",
      Status.UPSTREAM_ERROR,
    );
    return true;
  }

  private handle(event: RdpEvent): void {
    const display = this.host.display;
    switch (event.k) {
      case "send":
        this.write(event.data);
        break;
      case "tls":
        this.upgradeTls();
        break;
      case "redirect":
        this.follow(event);
        break;
      case "connected":
        this.desktopReady(event.w, event.h);
        break;
      case "resize":
        if (this.refuseScreen(event.w, event.h)) break;
        this.width = event.w;
        this.height = event.h;
        display.resize(event.w, event.h);
        break;
      case "dirty":
        display.damage({ x: event.x, y: event.y, w: event.w, h: event.h });
        if (!this.painted) {
          this.painted = true;
          this.host.drawn();
        }
        break;
      case "graphics":
        this.graphicsMode(event.h264, event.version);
        break;
      case "graphicsStuck":
        this.reconnect();
        break;
      case "video":
        this.sendVideo(event.data);
        break;
      case "pointer":
        display.setCursor({
          width: event.w,
          height: event.h,
          hotspotX: event.hx,
          hotspotY: event.hy,
          rgba: event.data,
        });
        break;
      case "pointerDefault":
        display.cursorDefault();
        break;
      case "pointerHidden":
        display.cursorHidden();
        break;
      // Moving the user's own mouse is not possible in a browser.
      case "pointerPosition":
        break;
      case "clipboard":
        this.host.clipboard(event.text);
        break;
      case "audio":
        this.host.audio(event.rate, event.channels, event.data);
        break;
      case "microphone":
        this.wantsMicrophone(event.rate, event.channels);
        break;
      case "logon":
      case "log":
      case "debug":
      case "terminated":
      case "error":
        this.report(event);
        break;
      default:
        this.clipboardPeer.handle(event);
    }
  }

  private desktopReady(width: number, height: number): void {
    if (this.refuseScreen(width, height)) return;
    this.answered();
    this.connected = true;
    this.width = width;
    this.height = height;
    this.host.display.setSource(this);
    this.host.display.resize(width, height);
    this.syncLocks(this.keyboard.locks);
    this.clipboardPeer.connected();
    this.host.ready();
  }

  /** What the engine has to say, and the two ways a session ends. */
  private report(
    event: Extract<
      RdpEvent,
      { k: "logon" | "log" | "debug" | "terminated" | "error" }
    >,
  ): void {
    switch (event.k) {
      case "logon":
        this.host.log("info", "RDP logon complete");
        break;
      case "log":
        this.host.log("warn", event.message);
        break;
      case "debug":
        this.host.log("debug", event.message);
        break;
      case "terminated":
        this.host.log("info", "RDP session ended", { reason: event.reason });
        if (!this.stopped)
          this.host.fail("The server ended the session", Status.SESSION_CLOSED);
        break;
      case "error": {
        const kind = errorKind(event.kind, event.message);
        const [message, status] = KIND_STATUS[kind] ?? KIND_STATUS.protocol;
        this.host.log("warn", "RDP error", {
          kind: event.kind,
          error: event.message,
        });
        if (!this.stopped) this.host.fail(message, status);
      }
    }
  }

  private get wantsH264(): boolean {
    return this.h264Allowed && !this.needed;
  }

  private graphicsMode(h264: boolean, version: number): void {
    this.clearSwitch();
    this.graphicsUp = true;
    this.h264 = h264;
    this.painted = false;
    this.host.log("info", "RDP graphics", {
      h264,
      version: version.toString(16),
    });
    // The server forgot its surfaces, so the browser's player starts new too.
    this.closeVideo();
    if (h264) {
      this.videoStream = this.host.out.openStream();
      this.host.toOwner(
        encode(
          "video",
          this.videoStream,
          0,
          `${GRAPHICS_MIMETYPE};mode=${this.host.settings.get(H264_SETTING)}`,
        ),
      );
    }
    if (this.h264Asked !== this.wantsH264) this.switchGraphics();
  }

  /** Asks the server to start its graphics over, in the mode wanted now. */
  private switchGraphics(): void {
    // Before the first answer there is nothing to switch, it follows then.
    if (!this.rdp || !this.graphicsUp || this.stopped) return;
    this.h264Asked = this.wantsH264;
    this.clearSwitch();
    this.switchTimer = setTimeout(() => {
      this.host.log("warn", "The RDP server did not restart its graphics");
      this.reconnect();
    }, SWITCH_MS);
    this.rdp.set_h264(this.h264Asked);
    this.pump();
  }

  private clearSwitch(): void {
    if (this.switchTimer) clearTimeout(this.switchTimer);
    this.switchTimer = null;
  }

  private closeVideo(): void {
    if (this.videoStream === null) return;
    this.host.toOwner(encode("end", this.videoStream));
    this.host.out.closeStream(this.videoStream);
    this.videoStream = null;
  }

  private sendVideo(data: Uint8Array): void {
    if (this.videoStream === null) return;
    const length = Buffer.alloc(4);
    length.writeUInt32LE(data.length);
    this.host.toOwner(
      blobInstructions(this.videoStream, Buffer.concat([length, data])),
    );
  }

  private wantsMicrophone(rate: number, channels = 1): void {
    this.host.log("info", "RDP microphone", { rate, channels });
    this.host.microphone(rate > 0 ? { rate, channels } : null);
  }

  microphone(pcm: Buffer): void {
    if (!this.connected || !this.rdp || !this.socket) return;
    if (this.socket.writableLength > MICROPHONE_BACKLOG) return;
    this.rdp.microphone(pcm);
    this.pump();
  }

  drawHere(on: boolean): void {
    if (this.needed === on) return;
    this.needed = on;
    if (this.h264Asked !== this.wantsH264) this.switchGraphics();
  }

  drawsHere(): boolean {
    return !this.h264 && this.painted;
  }

  /** The browser drew a frame, lost its picture or can't play it at all. */
  acked(index: number, message: string, status: number): void {
    if (index !== this.videoStream) return;
    if (status === Status.SUCCESS) {
      // The player also says OK once, when it opens.
      if (!/^\d+$/.test(message)) return;
      this.rdp?.frame_done(Number(message));
      this.pump();
      return;
    }
    this.host.log("warn", "The browser could not play the RDP video", {
      asked: message,
    });
    if (message !== "restart") this.h264Allowed = false;
    this.switchGraphics();
  }

  png(x: number, y: number, w: number, h: number): Uint8Array {
    return this.rdp?.encode_png(x, y, w, h) ?? new Uint8Array();
  }

  jpeg(
    x: number,
    y: number,
    w: number,
    h: number,
    quality: number,
  ): Uint8Array {
    return this.rdp?.encode_jpeg(x, y, w, h, quality) ?? new Uint8Array();
  }

  mouse(x: number, y: number, mask: number): void {
    if (!this.connected || this.host.settings.bool("read-only")) return;
    this.rdp?.mouse(Math.max(0, x), Math.max(0, y), mask);
    this.pump();
  }

  key(keysym: number, pressed: boolean): void {
    if (!this.connected || this.host.settings.bool("read-only")) return;
    if (this.heldKeys) {
      this.heldKeys.push([keysym, pressed]);
      return;
    }
    this.sendKey(keysym, pressed);
  }

  private sendKey(keysym: number, pressed: boolean): void {
    for (const out of this.keyboard.key(keysym, pressed)) {
      if ("locks" in out) this.syncLocks(out.locks);
      else if ("scancode" in out) this.rdp?.key(out.scancode, out.down);
      else this.rdp?.unicode(out.unicode, out.down);
    }
    this.pump();
  }

  private syncLocks(locks: Locks): void {
    this.rdp?.sync_locks(false, locks.num, locks.caps);
  }

  resize(width: number, height: number, askedDpi: number): void {
    const next = nextSize(this.size, width, height, askedDpi);
    if (!next) return;
    this.size = next;
    // The monitors say how large the desktop is.
    if (this.monitors.length > 0) return;
    const { dpi } = next;
    const method = this.host.settings.get("resize-method", "display-update");
    if (method !== "display-update" && method !== "reconnect") return;
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    // Wait for the window to settle before asking the server.
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      if (!this.connected || this.stopped) return;
      if (method === "display-update") {
        if (this.rdp?.resize(next.width, next.height, scaleFromDpi(dpi))) {
          this.pump();
          return;
        }
      }
      this.reconnect();
    }, 400);
  }

  argument(name: string, value: string): void {
    if (name !== MONITORS_ARGUMENT || this.maxMonitors < 2) return;
    if (this.host.settings.bool("read-only")) return;
    const monitors = parseMonitors(value);
    if (!monitors) {
      this.host.log("warn", "Refused a monitor layout");
      return;
    }
    if (JSON.stringify(monitors) === JSON.stringify(this.monitors)) return;
    this.monitors = monitors;
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      this.applyMonitors();
    }, 400);
  }

  /** Asks the server for the monitors, or for one again when there are none. */
  private applyMonitors(): void {
    if (!this.connected || this.stopped) return;
    const { width, height, dpi } = this.size;
    const wanted =
      this.monitors.length > 0
        ? monitorBounds(this.monitors)
        : { width, height };
    const asked =
      this.monitors.length > 0
        ? this.rdp?.set_monitors(JSON.stringify(this.monitors))
        : this.rdp?.resize(width, height, scaleFromDpi(dpi));
    this.host.log("info", "RDP monitors changed", {
      monitors: this.monitors.length || 1,
      ...wanted,
      live: !!asked,
    });
    if (!asked) {
      this.reconnect();
      return;
    }
    this.pump();
    if (this.layoutTimer) clearTimeout(this.layoutTimer);
    this.layoutTimer = setTimeout(() => {
      this.layoutTimer = null;
      if (!this.connected || this.stopped) return;
      if (this.width === wanted.width && this.height === wanted.height) return;
      this.host.log("info", "The RDP server kept its size, reconnecting");
      this.reconnect();
    }, LAYOUT_MS);
  }

  /** Server redirection (GNOME Remote Login): reconnect to the new target. */
  private follow(event: Extract<RdpEvent, { k: "redirect" }>): void {
    if (this.stopped) return;
    const s = this.host.settings;
    const next = redirectTarget(
      event,
      s.get("hostname"),
      s.int("port", 3389),
      this.hops,
    );
    if (!next) {
      this.host.log("warn", "RDP redirect refused");
      this.host.fail(
        "The server asked for a redirect that was refused",
        Status.UPSTREAM_ERROR,
      );
      return;
    }
    this.hops += 1;
    this.redirect = next;
    this.host.log("info", "RDP redirect followed", { hop: this.hops });
    this.reconnect();
  }

  /** Guacamole's "reconnect" resize: a fresh connection at the new size. */
  private reconnect(): void {
    this.connected = false;
    this.answered();
    this.clearSwitch();
    this.closeVideo();
    this.host.microphone(null);
    if (this.layoutTimer) clearTimeout(this.layoutTimer);
    this.layoutTimer = null;
    this.clipboardPeer.reset();
    this.h264 = false;
    this.painted = false;
    this.rdp?.shutdown();
    this.pump();
    this.gateway?.abort();
    this.gateway = null;
    this.socket?.destroy();
    this.rdp?.free();
    this.rdp = null;
    this.raw = null;
    this.socket = null;
    this.drive?.reset();
    this.prints.reset();
    this.connect();
  }

  clipboard(text: string): void {
    this.clipboardPeer.setText(text);
  }

  private holdKeys(): void {
    // Windows has to take the new format list before a Ctrl+V reaches it,
    // or it pastes the old clipboard (#29). Keys wait a moment, in order.
    this.heldKeys ??= [];
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(
      () => this.releaseKeys(),
      CLIPBOARD_KEY_HOLD_MS,
    );
  }

  private releaseKeys(): void {
    const keys = this.heldKeys ?? [];
    this.heldKeys = null;
    this.holdTimer = null;
    if (!this.connected || this.stopped) return;
    for (const [keysym, pressed] of keys) this.sendKey(keysym, pressed);
    this.pump();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.gateway?.abort();
    this.answered();
    if (this.timer) clearInterval(this.timer);
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    if (this.holdTimer) clearTimeout(this.holdTimer);
    if (this.layoutTimer) clearTimeout(this.layoutTimer);
    this.clipboardPeer.reset();
    this.clearSwitch();
    try {
      this.rdp?.shutdown();
      this.pump();
    } catch {
      // The connection may already be gone.
    }
    this.socket?.end();
    setTimeout(() => this.socket?.destroy(), 500).unref?.();
    this.drive?.reset();
    this.prints.reset();
    this.rdp?.free();
    this.rdp = null;
  }
}
