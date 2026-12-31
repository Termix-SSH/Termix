import { trackConnection } from "../../../hosts/open-connections.js";
import type { Duplex } from "node:stream";
import { StreamPort } from "../rpc.js";
import {
  joinSshStream,
  plainConfig,
  portAsSocket,
  refusalFromStandIn,
  standInClient,
  type StandInClient,
} from "../transport-bridge.js";
import { agentRelay } from "../agent-relay.js";
import {
  type AnyFn,
  SandboxError,
  scrubSecrets,
  plainObject,
  promptOption,
} from "../bridge-values.js";
import { BridgeCore } from "../bridge-core.js";
import { releaseClient, watchClient } from "./ssh.js";

/** How long a prepared config's host key check stays usable. */
const PREPARED_MS = 15 * 60 * 1000;
/** A host key prompt the user never answers counts as refused. */
const VERIFY_MS = 5 * 60 * 1000;

interface PreparedEntry {
  verify: AnyFn | null;
  client: StandInClient;
}

export function installSshTransportCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;

  // A plugin that carries host connections: core asks it about each host
  // and gets the stream to the host back as a port.
  endpoint.handle("ssh.transports.provide", ([raw]) => {
    const provider = plainObject(raw);
    const claims = provider.claims;
    const open = provider.open;
    if (typeof claims !== "function" || typeof open !== "function") {
      throw new SandboxError(
        "A transport provider needs claims and open",
        "SANDBOX_VALUE",
        400,
      );
    }
    return bridge.callCtx("ssh.transports.provide", {
      claims: async (hostId: number, host?: unknown) =>
        (await (claims as AnyFn)(hostId, plainConfig(host))) === true,
      open: async (host: unknown) => {
        const port = await (open as AnyFn)(plainConfig(host));
        if (!(port instanceof StreamPort)) {
          throw new Error("The transport provider gave no stream");
        }
        return portAsSocket(port);
      },
    });
  });

  // A jump chain ends at a client core holds, reached like ssh.connect's.
  endpoint.handle("ssh.jumpChain", async ([jumpHosts, options]) => {
    const opts = plainObject(options);
    const chain = (await bridge.callCtx(
      "ssh.jumpChain",
      Array.isArray(jumpHosts) ? jumpHosts.map(plainObject) : [],
      {
        ...(opts.forHost !== undefined ? { forHost: opts.forHost } : {}),
        ...promptOption(opts.prompt),
      },
    )) as { client: unknown; host: unknown; dispose: () => void };
    const id = bridge.addRef("client", chain.client);
    watchClient(bridge, id, chain.client);
    return {
      client: { $ssh: id },
      host: (await bridge.mayReadCredentials())
        ? chain.host
        : scrubSecrets(chain.host),
      dispose: () => {
        releaseClient(bridge, id);
        chain.dispose();
      },
    };
  });

  // The plugin runs its own ssh2 client. Core builds the config against a
  // stand-in client and keeps the host key check; the plugin's client asks
  // ssh.verifyHostKey for every key it is shown.
  endpoint.handle("ssh.prepare", async ([host, options]) => {
    const opts = plainObject(options);
    const client = standInClient();
    const socketId =
      typeof opts.hostKeySocket === "string" ? opts.hostKeySocket : "";
    const built = (await bridge.callCtx("ssh.prepare", host, {
      purpose: opts.purpose,
      ...(typeof opts.profile === "string" ? { profile: opts.profile } : {}),
      ...(Number.isInteger(opts.serverHostId)
        ? { serverHostId: opts.serverHostId }
        : {}),
      interactive: opts.interactive === true,
      ...(typeof opts.log === "function" ? { log: opts.log } : {}),
      client,
      hostKeySocket: (socketId && bridge.sockets.get(socketId)) || null,
    })) as {
      config: Record<string, unknown>;
      outcome: unknown;
      authType: unknown;
      onBanner?: AnyFn;
      onAuthFailed?: AnyFn;
    };
    const { hostVerifier, agent, ...rest } = built.config;
    const relay = agentRelay(agent);
    const id = bridge.addRef("prepared", {
      verify:
        typeof hostVerifier === "function" ? (hostVerifier as AnyFn) : null,
      client,
    } satisfies PreparedEntry);
    setTimeout(() => bridge.refs.delete(id), PREPARED_MS).unref?.();
    return {
      prepared: id,
      config: plainConfig(rest),
      ...(relay ? { agent: relay } : {}),
      outcome: built.outcome,
      authType: built.authType,
      ...(built.onBanner ? { onBanner: built.onBanner } : {}),
      ...(built.onAuthFailed ? { onAuthFailed: built.onAuthFailed } : {}),
    };
  });
  endpoint.handle("ssh.verifyHostKey", async ([id, key]) => {
    const entry = bridge.ref<PreparedEntry>(id, "prepared");
    if (!entry.verify || !Buffer.isBuffer(key) || key.length > 64 * 1024) {
      return { valid: false, message: "The host key could not be checked" };
    }
    const verify = entry.verify;
    const valid = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), VERIFY_MS);
      try {
        verify(key, (ok: unknown) => {
          clearTimeout(timer);
          resolve(ok === true);
        });
      } catch {
        clearTimeout(timer);
        resolve(false);
      }
    });
    if (valid) return { valid: true };
    return { valid: false, ...refusalFromStandIn(entry.client) };
  });

  // The bytes to the host: core opens the socket (or the proxy, jump or
  // provided route) and the plugin's client speaks SSH over the stream.
  endpoint.handle("ssh.openTransport", async ([host, config, options]) => {
    const cfg = plainObject(config);
    const opts = plainObject(options);
    if (typeof cfg.host !== "string" || !cfg.host) {
      throw new SandboxError(
        "ctx.ssh.openTransport needs the config from ctx.ssh.prepare",
        "SANDBOX_VALUE",
        400,
      );
    }
    const target: Record<string, unknown> = {
      host: cfg.host,
      port: Number.isInteger(cfg.port) ? cfg.port : 22,
    };
    const opened = (await bridge.callCtx("ssh.openTransport", host, target, {
      ...(opts.resolveDns === false ? { resolveDns: false } : {}),
      ...(opts.portKnock === false ? { portKnock: false } : {}),
      ...(typeof opts.log === "function" ? { log: opts.log } : {}),
      ...promptOption(opts.prompt),
    })) as { jumpClient: unknown; via: string };
    let jumpClient: { $ssh: string } | null = null;
    if (opened.jumpClient) {
      const jumpId = bridge.addRef("client", opened.jumpClient);
      watchClient(bridge, jumpId, opened.jumpClient);
      jumpClient = { $ssh: jumpId };
    }
    let sock = target.sock as Duplex | undefined;
    // The plugin brought its own stream for a direct connection.
    if (!sock && opts.ownSock === true) {
      return { via: opened.via, jumpClient, sock: null };
    }
    if (!sock) {
      const net = await import("node:net");
      // Keys go out at once, like OpenSSH does for a terminal.
      sock = net.connect({
        host: String(target.host),
        port: Number(target.port) || 22,
        noDelay: true,
      });
    } else {
      (sock as Duplex & { setNoDelay?: (on: boolean) => void }).setNoDelay?.(
        true,
      );
    }
    const port = endpoint.openStream();
    bridge.track(sock, port);
    joinSshStream(sock, port);
    // A connect policy can end it: closing the socket ends the plugin's client.
    const opening = sock;
    const untrack = trackConnection(plainObject(host).id, () =>
      opening.destroy(),
    );
    opening.once("close", untrack);
    return { via: opened.via, jumpClient, sock: port };
  });
}
