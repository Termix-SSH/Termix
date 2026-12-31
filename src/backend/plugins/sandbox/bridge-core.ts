/**
 * What every call of one plugin shares: its process, its open handles and the
 * one gate. Each incoming call passes runForToken before its handler runs, and
 * then lands on the plugin's own ctx, which checks the capability. Handlers in
 * calls/ never look up a token or a capability themselves.
 */
import { DurableRegistrations } from "./durable.js";
import type { Duplex } from "node:stream";
import type { Request, Response, Router } from "express";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import {
  getActor,
  getActorSessionId,
  getActorTrail,
  runAsActor,
} from "../actor.js";
import { hasCapability } from "../permissions.js";
import { Endpoint, StreamPort, type Transport } from "./rpc.js";
import { SandboxTokenStore, type ActorGrant } from "./tokens.js";
import { type SqlDialect } from "./sql-guard.js";
import { SnapshotLockProvider } from "./provider-bridge.js";
import {
  type AnyFn,
  type CtxObject,
  SandboxError,
  type RefKind,
  type NodeReadable,
} from "./bridge-values.js";
import { readPath } from "./bridge-paths.js";

/** One-off jobs (schedule.after) a plugin may have waiting at once. */
export const MAX_PENDING_TIMERS = 10_000;

/** Grace after a call ends before its token stops working. */
const REQUEST_TOKEN_GRACE_MS = 30_000;

export interface BridgeOptions {
  manifest: PluginManifest;
  ctx: CtxObject;
  tokens: SandboxTokenStore;
  dialect: SqlDialect;
  /** Called when the plugin's process was asked to do work. */
  touch?: (reason: string) => void;
  log?: (line: string) => void;
  /** The process sent something no honest runtime sends. */
  onAbuse?: (reason: string) => void;
  /**
   * Registrations that outlive this process, for plugins that stop when
   * idle. Without it they go through ctx and end with the process.
   */
  durable?: DurableRegistrations | null;
  /** The plugin says it has (or no longer has) work that needs it running. */
  keepAwake?: (reason: string, awake: boolean) => void;
}

export class BridgeCore {
  readonly pluginId: string;
  readonly endpoint: Endpoint;
  readonly manifest: PluginManifest;
  readonly ctx: CtxObject;
  readonly tokens: SandboxTokenStore;
  readonly dialect: SqlDialect;
  readonly log: (line: string) => void;
  readonly touch: (reason: string) => void;
  router: Router | null = null;
  routerRaw = false;
  routerPublicAuthorization = false;
  readonly ownTables = new Set<string>();
  /** Core's table objects, so a { $table } from the child finds the real one. */
  readonly tablesByName = new Map<string, unknown>();
  readonly refTables = new Set<string>();
  readonly refs = new Map<string, { kind: RefKind; obj: unknown }>();
  /** Host id per ssh client, only for the test exec capture. */
  readonly clientHosts = new WeakMap<object, number | null>();
  nextRef = 1;
  readonly provided = new Map<string, unknown>();
  readonly serviceRefs = new Map<string, string>();
  readonly wsHandlers = new Set<string>();
  /** Open plugin sockets by their stream id, for ssh.prepare's host key prompt. */
  readonly sockets = new Map<string, import("ws").WebSocket>();
  /** Open client WebSocket and raw-upgrade sockets held by this bridge. */
  clientSockets = 0;
  /** Streams core opened for the plugin, closed with its process. */
  readonly openStreams = new Map<string, Duplex>();
  readonly unjoins = new Map<string, () => void>();
  /** Incoming remote forward connections waiting for the plugin's answer. */
  readonly pendingTcp = new Map<
    string,
    { accept: () => Duplex; reject: () => void; timer: NodeJS.Timeout }
  >();
  readonly tcpWatched = new Set<string>();
  /** Requests in flight, by the token the child got for them. */
  readonly liveRequests = new Map<
    string,
    { req: Request; res: Response; handedOff: boolean }
  >();
  lockProvider: SnapshotLockProvider | null = null;
  readonly declaredSchedules: Set<string>;
  readonly declaredEvents: Set<string>;
  readonly declaredRegistry: Set<string>;
  readonly durable: DurableRegistrations | null;
  readonly keepAwake: (reason: string, awake: boolean) => void;
  /** schedule.after jobs still waiting; they would be lost with the process. */
  pendingTimers = 0;
  closed = false;

  constructor(transport: Transport, options: BridgeOptions) {
    this.manifest = options.manifest;
    this.pluginId = options.manifest.id;
    this.ctx = options.ctx;
    this.tokens = options.tokens;
    this.dialect = options.dialect;
    this.log = options.log ?? (() => {});
    this.touch = options.touch ?? (() => {});
    this.durable = options.durable ?? null;
    this.keepAwake = options.keepAwake ?? (() => {});
    const sandbox = options.manifest.sandbox ?? {};
    this.declaredSchedules = new Set(
      (sandbox.schedules ?? []).map((s) => s.id),
    );
    this.declaredEvents = new Set(sandbox.events ?? []);
    this.declaredRegistry = new Set(sandbox.registry ?? []);

    this.endpoint = new Endpoint(transport, {
      side: "h",
      strict: true,
      // No actor means background work. A token for nobody would only expire
      // and leave timers started in activate or a callback refused 30 s later.
      outboundToken: () =>
        getActor() ? this.mintForCurrentActor() : undefined,
      outboundActor: () => getActor(),
      inbound: (token, run) => this.runForToken(token, run),
      settled: (token) => this.releaseLater(token),
      unmarshalHook: (record) =>
        typeof record.$table === "string"
          ? this.tablesByName.get(record.$table)
          : undefined,
      onBadMessage: (reason) =>
        this.log(`[sandbox] ${this.pluginId} sent a bad message: ${reason}`),
      onAbuse: options.onAbuse,
    });
  }

  /** Number of open client WebSocket and raw-upgrade sockets. */
  openClientSocketCount(): number {
    return this.clientSockets;
  }

  close(reason: string): void {
    this.closed = true;
    this.endpoint.close(reason);
    this.tokens.revokePlugin(this.pluginId);
    this.refs.clear();
    this.serviceRefs.clear();
    this.provided.clear();
    this.tcpWatched.clear();
    this.liveRequests.clear();
    this.tablesByName.clear();
    this.lockProvider = null;
    this.router = null;
    for (const pending of this.pendingTcp.values()) {
      clearTimeout(pending.timer);
      pending.reject();
    }
    this.pendingTcp.clear();
    for (const stream of this.openStreams.values()) stream.destroy();
    this.openStreams.clear();
    this.unjoins.clear();
    this.sockets.clear();
    this.clientSockets = 0;
  }

  /** A stream core holds for the plugin, closed when the plugin says so. */
  track(
    stream: Duplex | NodeReadable,
    port: StreamPort,
    unjoin?: () => void,
  ): void {
    const held = stream as Duplex;
    this.openStreams.set(port.sid, held);
    if (unjoin) this.unjoins.set(port.sid, unjoin);
    held.once?.("close", () => {
      this.openStreams.delete(port.sid);
      this.unjoins.delete(port.sid);
    });
  }

  /**
   * A channel core holds that the plugin now hands back as a sock: core
   * stops moving its bytes to the plugin and uses it directly.
   */
  takeStream(sid: unknown): Duplex {
    const key = String(sid);
    const stream = this.openStreams.get(key);
    const unjoin = this.unjoins.get(key);
    if (!stream || !unjoin) {
      throw new SandboxError("That stream is gone", "SANDBOX_HANDLE", 410);
    }
    this.openStreams.delete(key);
    this.unjoins.delete(key);
    unjoin();
    return stream;
  }

  /** A token for whoever core is acting as right now, for a call into the child. */
  mintForCurrentActor(kind: ActorGrant["kind"] = "callback"): string {
    return this.tokens.mint({
      pluginId: this.pluginId,
      userId: getActor() ?? "",
      sessionId: getActorSessionId(),
      trail: getActorTrail(),
      kind,
    });
  }

  releaseLater(token: string | undefined): void {
    if (!token) return;
    // Short grace so a reply still in flight can finish its own ctx calls.
    this.tokens.touch(token, REQUEST_TOKEN_GRACE_MS);
  }

  /**
   * Runs an incoming call as the user its token stands for. An unknown,
   * expired or foreign token is refused, never treated as background work.
   */
  runForToken<T>(token: string | undefined, run: () => T): T {
    this.touch(token === undefined ? "own ctx call" : "ctx call for a user");
    if (token === undefined) return run();
    const grant = this.tokens.resolve(token, this.pluginId);
    if (!grant) {
      throw new SandboxError(
        "This plugin call has no valid actor",
        "SANDBOX_TOKEN",
      );
    }
    if (!grant.userId) return run();
    return runAsActor(
      grant.userId,
      "request",
      run,
      grant.sessionId,
      grant.trail,
    );
  }

  async mayReadCredentials(): Promise<boolean> {
    return hasCapability(
      this.pluginId,
      "credentials:read",
      this.manifest.capabilities,
    );
  }

  addRef(kind: RefKind, obj: unknown): string {
    const id = `${kind}${this.nextRef++}`;
    this.refs.set(id, { kind, obj });
    return id;
  }

  ref<T>(id: unknown, kind: RefKind): T {
    const entry = this.refs.get(String(id));
    if (!entry || entry.kind !== kind) {
      throw new SandboxError("That handle is gone", "SANDBOX_HANDLE", 410);
    }
    return entry.obj as T;
  }

  callCtx(dotted: string, ...args: unknown[]): unknown {
    const fn = readPath(this.ctx, dotted);
    if (typeof fn !== "function") {
      throw new SandboxError(
        `ctx.${dotted} is not available`,
        "SANDBOX_UNSUPPORTED",
        501,
      );
    }
    const parent = dotted.split(".").slice(0, -1).join(".");
    return (fn as AnyFn).apply(readPath(this.ctx, parent) as object, args);
  }
}
