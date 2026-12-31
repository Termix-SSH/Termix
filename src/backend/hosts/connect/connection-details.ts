/**
 * Keeps what each open SSH connection agreed on. ssh2 has no API for the
 * server version or the login method, so those are read from its protocol.
 */
import { createHash, randomUUID } from "crypto";
import type { Client } from "ssh2";
import type {
  ConnectionDetails,
  ConnectionHop,
  DirectionPair,
} from "../../../types/connection-details.js";
import type { SOCKS5Config } from "../../network/socks5-helper.js";
import { closeClient } from "../close-client.js";
import {
  connectionGeneration,
  cutSince,
  trackConnection,
} from "../open-connections.js";

interface Target {
  userId: string;
  hostId: number | null;
  name: string;
  address: string;
  port: number;
  username: string;
  purpose: string;
}

/** How a socket reaches the host it was opened for. */
export type Transport =
  | { kind: "jump"; through: Client }
  | { kind: "proxy"; proxies: Array<{ address: string; port: number | null }> }
  | { kind: "provided" };

/** The proxies a SOCKS5 socket goes through, without their logins. */
export function proxyTransport(proxy: SOCKS5Config): Transport {
  const chain = proxy.socks5ProxyChain?.length
    ? proxy.socks5ProxyChain.map((node) => ({
        address: node.host,
        port: node.port ?? null,
      }))
    : [{ address: proxy.socks5Host ?? "", port: proxy.socks5Port ?? 1080 }];
  return { kind: "proxy", proxies: chain };
}

interface Entry {
  target: Target;
  id: string;
  hostKey: string;
  attempt: string;
  login: string[];
  /** Tells a cut that came during the login. */
  generation: number;
  untrack?: () => void;
  agreed: Omit<ConnectionDetails, "id" | "login" | "hostKeyFingerprint"> | null;
  ready: boolean;
}

const entries = new WeakMap<object, Entry>();
const open = new Set<Entry>();
const transports = new WeakMap<object, Transport>();

/** Says how a socket was made, before a client connects over it. */
export function noteTransport(sock: unknown, transport: Transport): void {
  if (sock && typeof sock === "object") transports.set(sock, transport);
}

interface Negotiated {
  kex?: string;
  serverHostKey?: string;
  cs?: { cipher?: string; mac?: string; compress?: string };
  sc?: { cipher?: string; mac?: string; compress?: string };
}

/* The parts of ssh2 this reads. */
interface Protocol {
  _remoteIdentRaw?: Buffer | string;
  _handlers?: Record<string, ((...args: unknown[]) => unknown) | undefined>;
  [method: string]: unknown;
}

interface ClientInternals {
  _protocol?: Protocol;
  _remoteVer?: string;
  _sock?: object;
}

const AUTH_METHODS: Record<string, string> = {
  authPassword: "password",
  authPK: "publickey",
  authKeyboard: "keyboard-interactive",
  authHostbased: "hostbased",
  authNone: "none",
};

function keyMethod(key: unknown): string {
  const parsed = key as
    { isPrivateKey?: () => boolean; type?: string } | undefined;
  if (parsed?.type?.includes("-cert-")) return "certificate";
  return parsed?.isPrivateKey?.() === false ? "agent" : "publickey";
}

/** Notes which auth method is in flight, so the one that worked is known. */
function watchLogin(protocol: Protocol, entry: Entry): void {
  for (const [name, label] of Object.entries(AUTH_METHODS)) {
    const original = protocol[name];
    if (typeof original !== "function") continue;
    protocol[name] = function (this: unknown, ...args: unknown[]) {
      entry.attempt = name === "authPK" ? keyMethod(args[1]) : label;
      return original.apply(this, args);
    };
  }
  const handlers = protocol._handlers;
  const failure = handlers?.USERAUTH_FAILURE;
  if (!handlers || !failure) return;
  handlers.USERAUTH_FAILURE = (...args: unknown[]) => {
    // (protocol, methodsLeft, partialSuccess)
    if (args[2] === true && entry.attempt) entry.login.push(entry.attempt);
    return failure(...args);
  };
}

function pair(
  negotiated: Negotiated,
  field: "cipher" | "mac" | "compress",
): DirectionPair {
  return {
    toServer: negotiated.cs?.[field] ?? "",
    toClient: negotiated.sc?.[field] ?? "",
  };
}

const HIDDEN = { name: "", address: "", port: null, login: [] };

/**
 * Every stop before the host. A jump host signed in to by someone else was
 * lent by them, so it stays without details, and so does all before it.
 */
function pathTo(client: Client, viewerId: string): ConnectionHop[] {
  const sock = (client as unknown as ClientInternals)._sock;
  const transport = sock && transports.get(sock);
  if (!transport) return [];
  if (transport.kind === "provided") return [{ kind: "provided", ...HIDDEN }];
  if (transport.kind === "proxy") {
    return transport.proxies.map((proxy) => ({
      ...HIDDEN,
      kind: "proxy",
      address: proxy.address,
      port: proxy.port,
    }));
  }
  const hop = entries.get(transport.through);
  const before = pathTo(transport.through, viewerId);
  if (!hop) return before;
  if (hop.target.userId !== viewerId) {
    return [...before, { kind: "jump" as const }].map(({ kind }) => ({
      kind,
      ...HIDDEN,
    }));
  }
  const { name, address, port } = hop.target;
  return [
    ...before,
    { kind: "jump", name, address, port, login: [...hop.login] },
  ];
}

function onHandshake(client: Client, entry: Entry, agreed: Negotiated): void {
  const internals = client as unknown as ClientInternals;
  entry.attempt = "";
  entry.login = [];
  entry.ready = false;
  const { userId: _user, name: _name, ...target } = entry.target;
  entry.agreed = {
    ...target,
    since: new Date().toISOString(),
    serverVersion: String(
      internals._protocol?._remoteIdentRaw ?? internals._remoteVer ?? "",
    ).trim(),
    keyExchange: agreed.kex ?? "",
    hostKeyAlgorithm: agreed.serverHostKey ?? "",
    cipher: pair(agreed, "cipher"),
    mac: pair(agreed, "mac"),
    compression: pair(agreed, "compress"),
    path: pathTo(client, entry.target.userId),
  };
  if (internals._protocol) watchLogin(internals._protocol, entry);
}

/**
 * Follows a client from before it connects. A client that connects again is
 * only given the new target.
 */
export function observeConnection(client: Client, target: Target): void {
  if (!client || typeof client.on !== "function") return;
  const existing = entries.get(client);
  if (existing) {
    existing.target = target;
    existing.generation = connectionGeneration(target.hostId);
    return;
  }
  const entry: Entry = {
    target,
    id: randomUUID(),
    hostKey: "",
    attempt: "",
    login: [],
    generation: connectionGeneration(target.hostId),
    agreed: null,
    ready: false,
  };
  entries.set(client, entry);
  client.on("handshake", (agreed: unknown) =>
    onHandshake(client, entry, agreed as Negotiated),
  );
  client.prependListener("ready", () => {
    if (entry.attempt) entry.login.push(entry.attempt);
    entry.attempt = "";
    entry.ready = true;
    open.add(entry);
    const { hostId, userId } = entry.target;
    if (cutSince(hostId, entry.generation)) return closeClient(client);
    entry.untrack?.();
    entry.untrack = trackConnection(hostId, () => closeClient(client), userId);
  });
  client.on("close", () => {
    entry.untrack?.();
    entry.ready = false;
    open.delete(entry);
  });
}

type Verifier = (hostkey: Buffer, verify: (valid: boolean) => void) => void;

/** Remembers the key the server showed to this client. */
export function recordHostKey(client: Client, verifier: Verifier): Verifier {
  return (hostkey, verify) => {
    const entry = client && entries.get(client);
    if (entry) {
      const digest = createHash("sha256").update(hostkey).digest("base64");
      entry.hostKey = `SHA256:${digest.replace(/=+$/, "")}`;
    }
    verifier(hostkey, verify);
  };
}

function detailsOf(entry: Entry): ConnectionDetails | null {
  if (!entry.ready || !entry.agreed) return null;
  return {
    ...entry.agreed,
    id: entry.id,
    hostKeyFingerprint: entry.hostKey,
    login: [...entry.login],
  };
}

/** One client's connection, only for the user who opened it. */
export function connectionDetailsFor(
  client: Client | null | undefined,
  userId: string,
): ConnectionDetails | null {
  const entry = client ? entries.get(client) : undefined;
  return entry && entry.target.userId === userId ? detailsOf(entry) : null;
}

/** The user's open connections to a host, newest first. */
export function listConnectionDetails(
  userId: string,
  hostId: number,
): ConnectionDetails[] {
  return [...open]
    .filter(
      (entry) =>
        entry.target.userId === userId && entry.target.hostId === hostId,
    )
    .map(detailsOf)
    .filter((details): details is ConnectionDetails => details !== null)
    .sort((a, b) => b.since.localeCompare(a.since));
}
