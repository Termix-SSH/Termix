/**
 * SSH for a built-in feature: core's own connect pipeline, run as the acting
 * user. No capability check and nothing redacted, because a feature is part
 * of core. RBAC, connect rules, pool separation per user and the audit rows
 * are in hosts/connect, the same as for a plugin.
 */

import type { Client } from "ssh2";
import type {
  PluginSshConnectOptions,
  PluginSshExecOptions,
  PluginSshPromptChannel,
  PluginSshTransportProvider,
} from "../plugins/sdk/backend.js";
import { getActor } from "../plugins/actor.js";
import type { AuditCall } from "../plugins/audit-calls.js";
import type { DisposableBag } from "../plugins/disposables.js";
import {
  createHostConnections,
  sshAuthTypes,
  type HostConnection,
  type HostTarget,
  type PrepareOptions,
  type StartInteractionRequest,
} from "../hosts/connect/connections.js";
import { provideSshTransport } from "../hosts/connect/transport-providers.js";
import type { OpenTransportOptions } from "../hosts/connect/transport.js";
import type {
  MutableConnectConfig,
  SshConnectHost,
} from "../hosts/connect/types.js";

/**
 * On a host resolveHost returned: the user it was resolved for, so later work
 * with no actor (a poller) still runs as them. A symbol goes along when the
 * host is spread into a copy and never into JSON.
 */
const resolvedFor = Symbol("resolvedFor");

type ResolvedHost = SshConnectHost & { [resolvedFor]?: string };

function actingUser(host?: number | SshConnectHost): string {
  const userId =
    getActor() ??
    (typeof host === "object"
      ? (host as ResolvedHost)[resolvedFor]
      : undefined);
  if (userId) return userId;
  throw new Error(
    "ctx.ssh needs an acting user: call it inside a request or ctx.asUser",
  );
}

/**
 * A host the feature put together itself carries whatever userId its input
 * had, so it always runs as the acting user.
 */
function targetOf(host: number | SshConnectHost): HostTarget {
  const userId = actingUser(host);
  if (typeof host === "number") return { host, userId };
  return (host as ResolvedHost)[resolvedFor]
    ? { host, userId, savedId: host.id }
    : { host: { ...host, userId }, userId };
}

export type FeatureSsh = ReturnType<typeof createFeatureSsh>;

export function createFeatureSsh(
  id: string,
  bag: DisposableBag,
  audit: AuditCall,
) {
  const connections = createHostConnections({ owner: id, bag, audit });

  return {
    ...sshAuthTypes,

    /** Another way to reach hosts, used by every connection to them. */
    transports: {
      provide: (provider: PluginSshTransportProvider): void => {
        bag.add(provideSshTransport(id, provider), "ssh transport");
      },
    },

    connect: (
      host: number | SshConnectHost,
      options?: PluginSshConnectOptions,
    ): Promise<HostConnection> => connections.connect(targetOf(host), options),

    /** One command on a connection of its own. */
    exec: async (
      host: number | SshConnectHost,
      command: string,
      options?: PluginSshExecOptions,
    ) => connections.exec(targetOf(host), command, options),

    /** Borrows a pooled connection, one per user and host. */
    withConnection: async <T>(
      host: number | SshConnectHost,
      options: PluginSshConnectOptions & { pool: string },
      fn: (client: Client) => Promise<T>,
    ): Promise<T> => connections.withConnection(targetOf(host), options, fn),

    /** A client at the end of a jump chain, for forwarding past it. */
    jumpChain: async (
      jumpHosts: Array<{ hostId: number }>,
      options?: { prompt?: PluginSshPromptChannel },
    ) => connections.jumpChain(jumpHosts, actingUser(), options?.prompt),

    dropPooled: connections.dropPooled,

    /** The host with its secrets, or null when the user can't connect to it. */
    resolveHost: async (
      hostId: number,
      options?: { syncId?: string | null; allowMissingLogin?: boolean },
    ): Promise<SshConnectHost | null> => {
      const userId = actingUser();
      const host = await connections.resolveHost(hostId, userId, options);
      if (!host) return null;
      await audit("credentials_read", `host ${hostId}`, { success: true });
      return Object.assign(host, { [resolvedFor]: userId });
    },

    /** Fills an ssh2 config for a client the caller drives. Never connects. */
    prepare: async (host: SshConnectHost, options: PrepareOptions) =>
      connections.prepare(targetOf(host), options),

    /** Port knocking, jump hosts or proxy; sets config.sock. */
    openTransport: async (
      host: SshConnectHost,
      config: MutableConnectConfig,
      options?: OpenTransportOptions,
    ) => connections.openTransport(targetOf(host), config, options),

    /** The browser step behind an `<interaction>_auth_required` message. */
    startInteraction: async (
      interaction: string,
      request: StartInteractionRequest,
    ) => connections.startInteraction(interaction, request, actingUser()),

    cancelInteraction: async (
      interaction: string,
      request: { hostId?: number; requestId?: string },
    ) => connections.cancelInteraction(interaction, request, actingUser()),
  };
}
