import type { Client, ConnectConfig } from "ssh2";
import type { WebSocket } from "ws";
import type { HostSshOptions } from "../ssh-options.js";

/**
 * What a connection is for, as a free label ("terminal", "metrics"). Auth
 * providers see it; core attaches no meaning to any value.
 */
export type SshConnectPurpose = string;

/**
 * Keepalive, timeout and environment defaults for a kind of connection.
 * terminal: an interactive shell. session: a long-lived browsing session.
 * stream: a long transfer or console. forward: port forwarding. background:
 * short exec work such as polling. jump: a hop in a jump chain (core only).
 */
export type SshConnectProfile =
  "terminal" | "session" | "stream" | "forward" | "background" | "jump";

/** The resolved host fields the pipeline reads. */
export interface SshConnectHost {
  id: number;
  ip: string;
  port: number;
  username: string;
  userId?: string | null;
  syncId?: string | null;
  connectionOrigin?: "local" | "remote" | null;
  localOnly?: boolean | null;
  authType?: string | null;
  password?: string | null;
  key?: string | Buffer | null;
  keyPassword?: string | null;
  keyType?: string | null;
  certPublicKey?: string | null;
  /** The login is the owner's, lent to connect with. Never type it anywhere. */
  loginLent?: boolean;
  /**
   * Host-scope plugin settings by plugin id, filled in by the resolver so
   * synchronous hooks (keyboard-interactive handlers) can read them.
   */
  pluginSettings?: Record<string, Record<string, unknown>> | null;
  forceKeyboardInteractive?: boolean | null;
  sshOptions?: HostSshOptions | null;
  jumpHosts?: Array<{ hostId: number }> | null;
  useSocks5?: boolean | null;
  socks5Host?: string | null;
  socks5Port?: number | null;
  socks5Username?: string | null;
  socks5Password?: string | null;
  socks5ProxyChain?: unknown;
  portKnockSequence?: Array<{
    port: number;
    protocol?: string;
    delay?: number;
  }> | null;
  [key: string]: unknown;
}

export type MutableConnectConfig = ConnectConfig & Record<string, unknown>;

export type SshAuthLog = (
  level: "info" | "warning" | "error",
  message: string,
) => void;

export interface SshAuthEnv {
  /** The client about to connect; certificate auth patches it. */
  client: Client;
  /** The acting user. Certificates and tokens are cached per user. */
  userId: string;
  /** Server-side host id, used for per-host caches. */
  hostId: number;
  purpose: SshConnectPurpose;
  /** True when a person can answer prompts or finish a browser sign-in. */
  interactive: boolean;
  log: SshAuthLog;
}

/**
 * What preparing auth produced.
 *
 * `interaction-required` means a browser step has to happen first; the
 * transport turns `interaction` into its own message, for example
 * `opkssh_auth_required` over the terminal socket.
 */
export type SshAuthOutcome =
  | { status: "ready" }
  | {
      status: "interaction-required";
      interaction: string;
      message: string;
      /** Extra boolean the HTTP transports set in their 401 body. */
      flag?: string;
    }
  | {
      status: "error";
      code:
        | "missing-secret"
        | "invalid-key"
        | "passphrase-required"
        | "provider-missing"
        | "failed"
        | "access-denied"
        | "access-required";
      message: string;
      /** For access-required: a tab of the policy plugin where access is asked for. */
      requestTab?: string;
      /** For access-required: "verify" when that tab asks for a second factor. */
      requestKind?: string;
      /** For missing-secret: typing a password at a prompt would fix it. */
      askable?: boolean;
    }
  | {
      /** Try once more with these config changes. Used by Tailscale. */
      status: "retry";
      patch: Partial<MutableConnectConfig>;
      message: string;
    };

export interface SshAuthFailureContext {
  error: Error;
  /** How many retries this connection already made. */
  retries: number;
  /** A tunnelled socket cannot be reused for a retry. */
  canRetry: boolean;
  /** The server refused keyboard-interactive or none. */
  methodNotAvailable: boolean;
}

export interface SshInteractionRequest {
  userId: string;
  hostId: number;
  /** Host row as stored, not resolved. */
  host: { name?: string | null; ip: string; username: string };
  socket: WebSocket;
  requestOrigin: string;
  /** Anything the client sent with the start message. */
  payload: Record<string, unknown>;
}

interface SshAuthField {
  key: string;
  type:
    | "boolean"
    | "string"
    | "number"
    | "select"
    | "secret"
    | "textarea"
    | "custom";
  labelKey?: string;
  descriptionKey?: string;
  placeholderKey?: string;
  default?: unknown;
  options?: Array<{ value: string; labelKey: string }>;
  component?: string;
}

export interface SshAuthProvider {
  /** Stored in ssh_data.auth_type. */
  type: string;
  /** "core" for the built-ins, otherwise the registering plugin's id. */
  pluginId: string;
  labelKey: string;
  descriptionKey?: string;
  /** Editor fields, rendered by core unless the frontend registered an editor. */
  fields?: SshAuthField[];
  /** Also offered as a stored credential type. */
  credentialType?: boolean;
  /**
   * An older name for another type, kept so hosts and clients that still
   * send it connect. Never offered in pickers; imports store the target.
   */
  aliasOf?: string;
  /** Needs a browser sign-in or a person at the keyboard. */
  needsUserInteraction?: boolean;
  /** Carries a secret, so a shared host needs one resolved for the recipient. */
  requiresSecret?: boolean;
  /**
   * Can connect with nobody watching, for polling and batch work. Defaults to
   * true; false for types that need a person or a fresh browser sign-in.
   */
  supportsBackground?: boolean;
  /**
   * Works for a host that was never saved, so Quick Connect offers it.
   * Default false.
   */
  quickConnect?: boolean;
  /** Overrides applied to the base config before prepare runs. */
  connectOptions?: (
    host: SshConnectHost,
    purpose: SshConnectPurpose,
  ) => Partial<MutableConnectConfig> | Promise<Partial<MutableConnectConfig>>;
  /** The interaction name this provider's outcomes use, e.g. "browser-signin". */
  interaction?: string;
  /**
   * Starts the browser step behind an `interaction-required` outcome, for
   * transports that can show one (the terminal today).
   */
  startInteraction?: (request: SshInteractionRequest) => Promise<void>;
  /** Cancels a pending browser step, by request id or by host. */
  cancelInteraction?: (request: {
    userId: string;
    hostId?: number;
    requestId?: string;
  }) => void | Promise<void>;
  prepare: (
    config: MutableConnectConfig,
    host: SshConnectHost,
    env: SshAuthEnv,
  ) => Promise<SshAuthOutcome>;
  /**
   * Called when the server rejected auth. In process providers answer
   * synchronously so transports can decide on a retry before the socket's
   * close event; a provider in a plugin process answers with a Promise.
   * Cache cleanup inside runs in the background.
   */
  onAuthFailed?: (
    host: SshConnectHost,
    env: SshAuthEnv,
    context: SshAuthFailureContext,
  ) => SshAuthOutcome | undefined | Promise<SshAuthOutcome | undefined>;
  /**
   * Claims an ssh2 "banner" event during the handshake, for a provider whose
   * server holds the connection open pending an out-of-band step (Tailscale
   * SSH check mode). A transport that can show this to a person sends
   * `<type>_check_required` / `<type>_check_completed` over its socket;
   * `details` is merged into that message. Returning nothing leaves the
   * banner unhandled.
   */
  onBanner?: (
    banner: string,
    host: SshConnectHost,
    env: SshAuthEnv,
  ) => SshBannerDecision | undefined | Promise<SshBannerDecision | undefined>;
}

type SshBannerDecision =
  | {
      /** Hold the connect timeout open and wait for the out-of-band step. */
      action: "hold";
      /** How long to wait before failing the connection. */
      timeoutMs: number;
      message: string;
      details?: Record<string, unknown>;
    }
  | {
      /** The out-of-band step finished; resume the normal connect timeout. */
      action: "release";
      details?: Record<string, unknown>;
    };

export interface KeyboardInteractivePrompt {
  prompt: string;
  echo?: boolean;
}

/**
 * A round finished in a browser: open the URL, compare the code, continue.
 * `id` names the handler that claimed it; transports name their messages
 * after it.
 */
export interface BrowserSignInRound {
  kind: "browser";
  id: string;
  label: string;
  url: string | null;
  code: string;
  instructions: string;
}

/** What to do with one keyboard-interactive round. */
export type KeyboardInteractiveDecision =
  | { kind: "auto"; responses: string[] }
  | BrowserSignInRound
  | { kind: "totp"; promptIndex: number }
  | { kind: "input"; promptIndex: number; isPush: boolean };

/**
 * Interceptors run before the built-in classifier. A plugin that owns a
 * prompt style returns a decision; everyone else returns null.
 */
export interface KeyboardInteractiveInterceptor {
  id: string;
  pluginId: string;
  detect: (
    round: {
      name: string;
      instructions: string;
      prompts: KeyboardInteractivePrompt[];
    },
    host: SshConnectHost,
  ) =>
    | KeyboardInteractiveDecision
    | null
    | Promise<KeyboardInteractiveDecision | null>;
  /** Answer password prompts silently instead of asking the user. */
  autoAnswerPasswords?: (host: SshConnectHost) => boolean | Promise<boolean>;
  /** Lives in a plugin process: its answers are Promises. */
  remote?: boolean;
}

/**
 * How a transport asks a person something mid-connect.
 *
 * `ask` resolves with the typed answer, or null when the user gave up or the
 * transport has nobody to ask. The terminal answers over its WebSocket, the
 * file manager parks the connection and answers over HTTP.
 */
export interface SshPromptChannel {
  ask: (request: SshPromptRequest) => Promise<string | null>;
  /** Terminal socket used for the host key prompt, when there is one. */
  hostKeySocket?: WebSocket | null;
}

type SshPromptRequest =
  | { kind: "totp"; prompt: string; retry: boolean }
  | { kind: "input"; prompt: string; echo: boolean; isPush: boolean }
  | BrowserSignInRound;
