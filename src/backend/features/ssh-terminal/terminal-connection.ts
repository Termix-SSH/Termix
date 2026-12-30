import type { IncomingMessage } from "node:http";
import type { WebSocket } from "ws";
import type { Client as SSHClientType, ClientChannel } from "ssh2";
import type {
  HostSshOptions,
  PluginKeyboardInteractivePrompt,
  PluginSshPrepared,
  PluginWebSocketConnection,
} from "../../plugins/sdk/backend.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { TerminalSessionManager } from "./session-manager.js";
import type { ShareVisit } from "../session-sharing/visits.js";
import type { TmuxSessionsV1 } from "./services.js";
import type { TmuxSessionRef } from "./tmux-attach-plan.js";
import type { ZmodemGate } from "./zmodem.js";
import type { ProbedShell } from "./shell-hooks.js";
import type { X11Display } from "../shared/x11.js";
import type { TunnelSettings } from "./cloudflare-tunnel.js";
import type { FeatureContext } from "../types.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

export interface ConnectToHostData {
  cols: number;
  rows: number;
  hostConfig: {
    id: number;
    /** Names the host across a sync pair; `id` only names it locally. */
    syncId?: string | null;
    instanceId?: string;
    ip: string;
    port: number;
    username: string;
    password?: string;
    key?: string;
    keyPassword?: string;
    keyType?: string;
    authType?: string;
    credentialId?: number;
    userId?: string;
    forceKeyboardInteractive?: boolean;
    jumpHosts?: Array<{ hostId: number }>;
    useSocks5?: boolean;
    socks5Host?: string;
    socks5Port?: number;
    socks5Username?: string;
    socks5Password?: string;
    socks5ProxyChain?: unknown;
    portKnockSequence?: Array<{
      port: number;
      protocol?: "tcp" | "udp";
      delay?: number;
    }>;
    /** Keepalive, legacy algorithms, agent and environment options. */
    sshOptions?: HostSshOptions | null;
    pluginSettings?: Record<string, Record<string, unknown>>;
    /** When true, ignore key material and force password auth (fallback path). */
    passwordFallbackOnly?: boolean;
    /** Set when the login came from the prompt after a failed connect. */
    userTypedLogin?: boolean;
  };
  initialPath?: string;
  executeCommand?: string;
  /** Attach straight to this tmux session once the shell is ready
   * (tmux monitor opens its panes through a real PTY this way). */
  tmuxAttachSession?: string;
  /** The tmux session this tab showed before its session ended. Auto-Tmux
   * attaches it again when the host still has it. */
  tmuxReattach?: TmuxSessionRef;
  /** The browser handles ZMODEM (rz/sz), so transfers get binary frames. */
  zmodem?: boolean;
}

export interface ResizeData {
  cols: number;
  rows: number;
}

export interface TOTPResponseData {
  code?: string;
}

export interface TerminalSocketDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  sessionManager: TerminalSessionManager;
  /** The optional tmux.sessions service, as the acting user. */
  getTmux: () => Promise<TmuxSessionsV1 | null>;
  /** Trades a shared session's ticket for a place in it. */
  admitViewer: (ticket: string) => Promise<ShareVisit | null>;
  /** Hosts whose tunnel the registered transport opens, so it is not opened twice. */
  cloudflareClaims?: (hostId: number) => boolean;
}

/** What every socket of one terminal endpoint shares. */
export type TerminalShared = Pick<
  TerminalConnection,
  | "deps"
  | "ctx"
  | "sshLogger"
  | "authLogger"
  | "sessionManager"
  | "zmodemGates"
  | "bind"
>;

/** One round of questions a server asks during a login. */
export interface KeyboardRound {
  name: string;
  instructions: string;
  prompts: PluginKeyboardInteractivePrompt[];
  finish: (responses: string[]) => void;
}

/** Asks the person what the server wants to know. */
export interface LoginPrompts {
  readonly asked: boolean;
  readonly codeAsked: boolean;
  handle(round: KeyboardRound, host: SshConnectHost): Promise<void>;
}

/** A login question on the person's screen. */
export interface AuthQuestion {
  answer: (text: string) => void;
  /** The handler whose browser round is waiting for "<id>_auth_continue". */
  signInId?: string;
  /** Nobody will answer any more. */
  cancel?: () => void;
  timer: NodeJS.Timeout;
}

/** Everything one terminal socket keeps while it is open. */
export interface TerminalConnection {
  deps: TerminalSocketDeps;
  ctx: FeatureContext;
  sshLogger: FeatureLogger;
  authLogger: FeatureLogger;
  sessionManager: TerminalSessionManager;
  zmodemGates: Map<string, ZmodemGate>;
  bind: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R;
  connection: PluginWebSocketConnection;
  ws: WebSocket;
  req: IncomingMessage;
  urlObj: URL;
  userId: string;
  asSessionOwner: (run: () => Promise<void>) => Promise<void>;
  /** The session this socket drives, its own or one it attached to. */
  currentSessionId: string | null;
  /** The connect this socket works on. */
  attempt: ConnectAttempt | null;
  /** What the person is being asked right now. */
  question: AuthQuestion | null;
  /** A delay check is on its way, so another waits. */
  measuringDelay?: boolean;
  lastConnectOptions: Pick<
    ConnectToHostData,
    | "initialPath"
    | "executeCommand"
    | "tmuxAttachSession"
    | "tmuxReattach"
    | "zmodem"
  >;
  wsAlive: boolean;
  wsPingInterval: NodeJS.Timeout;
}

/** What one connectToHost attempt keeps while it runs. */
export interface ConnectAttempt {
  connectData: ConnectToHostData;
  hostConfig: ConnectToHostData["hostConfig"];
  initialPath: string | undefined;
  executeCommand: string | undefined;
  tmuxAttachSession: string | undefined;
  tmuxReattach: TmuxSessionRef | undefined;
  id: number;
  hostSyncId: string | null | undefined;
  clientUsername: string;
  password: string | undefined;
  key: string | undefined;
  keyPassword: string | undefined;
  keyType: string | undefined;
  authType: string | undefined;
  credentialId: number | undefined;
  clientIp: string;
  ip: string;
  port: number;
  username: string;
  sendLog: (
    stage: string,
    level: string,
    message: string,
    details?: Record<string, unknown>,
  ) => void;
  conn: SSHClientType;
  /** Over: failed, given up or its shell closed. Its late events mean nothing. */
  ended: boolean;
  /** The host let us in. */
  loggedIn: boolean;
  onConnectionTimeout: () => void;
  connectionTimeout: NodeJS.Timeout;
  bannerHoldPending: boolean;
  authRetries: number;
  isAuthRetrying: boolean;
  prepared: PluginSshPrepared | null;
  /** The host as it is dialed. */
  target: SshConnectHost;
  prompts: LoginPrompts;
  clearOnlineStatus: (() => void) | null;
  resolvedHostData:
    | (Record<string, unknown> & {
        id?: number;
        ip?: string;
        port?: number;
        username?: string;
        password?: string;
        key?: string;
        keyPassword?: string;
        keyType?: string;
        authType?: string;
        jumpHosts?: Array<{ hostId: number }>;
        useSocks5?: boolean;
        socks5Host?: string;
        socks5Port?: number;
        socks5Username?: string;
        socks5Password?: string;
        socks5ProxyChain?: unknown;
        portKnockSequence?: ConnectToHostData["hostConfig"]["portKnockSequence"];
        sshOptions?: HostSshOptions | null;
      })
    | null;
  serverHostId: number | null;
  autoTmuxEnabled: boolean;
  autoTmuxAskWhenOne: boolean;
  /** Set up shell integration in the new shell. */
  shellIntegration: boolean;
  /** The login shell, once asked. */
  probedShell: ProbedShell | null;
  x11Display: X11Display | null;
  tunnel: TunnelSettings;
  resolvedCredentials: {
    username: string;
    password: string | undefined;
    key: string | undefined;
    keyPassword: string | undefined;
    keyType: string | undefined;
    authType: string | undefined;
    certPublicKey: string | undefined;
  };
  connectHost: string;
  /** Every address of the host, in the order to try them. */
  addresses?: string[];
  /** The socket was dialed here, so a retry can dial the address again. */
  dialed?: boolean;
  dnsFailure: unknown;
  connectConfig: Record<string, unknown>;
  /** Closes what the SSH connection runs over and does not close itself. */
  dropTransport?: () => void;
  shellTimeout?: NodeJS.Timeout;
  shellStream: ClientChannel | null;
  /** The way through jump hosts, closed along with the session. */
  jumpClient: SSHClientType | null;
  /** The session made for this connection, from the login on. */
  boundSessionId: string | null;
  /** The shell ended while this socket still drove it. */
  shellEndedHere?: boolean;
}
