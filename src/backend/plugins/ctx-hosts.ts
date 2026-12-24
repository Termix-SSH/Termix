/**
 * ctx.hosts: the hosts a plugin's acting user can see, and the sharing
 * operations that need core's RBAC and secret-snapshot machinery.
 *
 * list/get/checkAccess need hosts:read. share and the share-target pickers
 * need hosts:write, because granting access to a host is a write on that
 * host even though the plugin owns neither the host nor the grant.
 */

import type { PluginHosts } from "@termix-ssh/plugin-sdk/backend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { assertCapability, capabilityRefused } from "./permissions.js";
import { hostSessionStatus } from "../hosts/host-session-status.js";
import { hostStatus, provideHostStatus } from "./host-status-provider.js";
import { provideActivity } from "./activity-provider.js";
import { createPluginHostImport } from "./ctx-host-import.js";
import type { AuditCall } from "./audit-calls.js";
import type { DisposableBag } from "./disposables.js";
import { provideHostLocks } from "../hosts/locks.js";
import { provideConnectPolicy } from "../hosts/connect-policy.js";
import {
  checkHostAccess,
  getVisibleHost,
  listVisibleHosts,
  recordHostActivity,
  trackHostSession,
  visibleHostStatus,
  visibleProbeTargets,
} from "../hosts/visible-hosts.js";
import { createHostWrites } from "../hosts/host-writes.js";
import { endHostConnections } from "../hosts/open-connections.js";
import { getErrorMessage } from "../utils/error-message.js";

interface Deps {
  manifest: PluginManifest;
  /** Where registerPort entries go, so deactivate removes them. */
  bag?: DisposableBag;
  audit: AuditCall;
}

/**
 * Host fields that carry secret material. Stripped from anything ctx.hosts or
 * ctx.ssh hands a plugin, unless the plugin holds credentials:read.
 */
export const HOST_SECRET_FIELDS = [
  "password",
  "key",
  "keyPassword",
  "privateKey",
  "passphrase",
  "sudoPassword",
  "socks5Password",
] as const;

/** A copy of a host with every secret field removed, nested ones included. */
export function redactHostSecrets<T extends Record<string, unknown>>(
  host: T,
): T {
  const copy: Record<string, unknown> = { ...host };
  for (const field of HOST_SECRET_FIELDS) delete copy[field];
  const terminalConfig = copy.terminalConfig;
  if (terminalConfig && typeof terminalConfig === "object") {
    const { sudoPassword: _sudo, ...rest } = terminalConfig as Record<
      string,
      unknown
    >;
    copy.terminalConfig = rest;
  }
  if (Array.isArray(copy.socks5ProxyChain)) {
    copy.socks5ProxyChain = copy.socks5ProxyChain.map((hop) =>
      hop && typeof hop === "object"
        ? redactHostSecrets(hop as Record<string, unknown>)
        : hop,
    );
  }
  return copy as T;
}

/** Runs a host write behind the capability check, a refusal audited. */
type Guard = <Args extends unknown[], Result>(
  action: string | null,
  details: (target: Args[0]) => string,
  run: (...args: Args) => Promise<Result>,
) => (...args: Args) => Promise<Result>;

export function createPluginHosts({ manifest, bag, audit }: Deps): PluginHosts {
  const pluginId = manifest.id;
  const declared = manifest.capabilities;

  const requireRead = () => assertCapability(pluginId, "hosts:read", declared);
  const requireReadSync = () => {
    if (!declared.includes("hosts:read")) {
      throw capabilityRefused(pluginId, "hosts:read");
    }
  };
  const requireWrite = () =>
    assertCapability(pluginId, "hosts:write", declared);

  const guarded: Guard =
    (action, details, run) =>
    async (...args) => {
      try {
        await requireWrite();
      } catch (error) {
        if (action) {
          await audit(action, details(args[0]), {
            success: false,
            errorMessage: getErrorMessage(error),
          });
        }
        throw error;
      }
      return run(...args);
    };
  const writes = createHostWrites({ id: pluginId, audit });
  const hostLabel = (hostId: number) => `host ${hostId}`;
  const picker = () => "share target picker";

  return {
    ...createPluginHostImport({ manifest, bag, audit }),

    list: async () => {
      await requireRead();
      return listVisibleHosts();
    },

    get: async (hostId) => {
      await requireRead();
      return getVisibleHost(hostId);
    },

    checkAccess: async (hostId, level) => {
      await requireRead();
      return checkHostAccess(hostId, level);
    },

    create: guarded(
      "hosts_create",
      (host) => host?.name ?? host?.ip ?? "host",
      writes.create,
    ),
    update: guarded("hosts_update", hostLabel, writes.update),
    delete: guarded("hosts_delete", hostLabel, writes.delete),
    listOwned: guarded(null, () => "", writes.listOwned),
    share: guarded("hosts_share", hostLabel, writes.share),
    setShares: guarded("hosts_set_shares", hostLabel, writes.setShares),
    listUsers: guarded("hosts_list_users", picker, writes.listUsers),
    listRoles: guarded("hosts_list_roles", picker, writes.listRoles),

    // Only the declaration is checked up front, like ctx.http.router.
    trackSession: (hostId: number) => {
      requireReadSync();
      return trackHostSession(hostId);
    },

    recordActivity: async (hostId, type, hostName) => {
      await requireRead();
      return recordHostActivity(hostId, type, hostName);
    },

    probeTargets: async (filter) => {
      await requireRead();
      return visibleProbeTargets(filter);
    },

    sessionActive: ((hostId: number) => {
      requireReadSync();
      return hostSessionStatus.hasActiveSession(hostId);
    }) as unknown as PluginHosts["sessionActive"],

    locks: {
      provide: (provider) => {
        if (!declared.includes("hosts:lock")) {
          throw capabilityRefused(pluginId, "hosts:lock");
        }
        const remove = provideHostLocks(
          pluginId,
          manifest.name || pluginId,
          provider,
        );
        void audit("host_locks_provide", `${pluginId} manages hosts`, {
          success: true,
        });
        const drop = bag?.add(remove, "host lock provider");
        return () => {
          drop?.();
          remove();
        };
      },
    },

    connectPolicy: {
      provide: (provider) => {
        if (!declared.includes("hosts:connect-policy")) {
          throw capabilityRefused(pluginId, "hosts:connect-policy");
        }
        const remove = provideConnectPolicy(pluginId, provider);
        void audit(
          "host_connect_policy_provide",
          `${pluginId} decides who can connect`,
          { success: true },
        );
        const drop = bag?.add(remove, "connect policy provider");
        return () => {
          drop?.();
          remove();
        };
      },
      disconnect: async (hostId, options) => {
        if (!declared.includes("hosts:connect-policy")) {
          throw capabilityRefused(pluginId, "hosts:connect-policy");
        }
        if (!Number.isSafeInteger(hostId) || hostId <= 0) {
          throw new Error("A host id is required");
        }
        const reason =
          typeof options?.reason === "string"
            ? options.reason.slice(0, 300)
            : "";
        const count = endHostConnections(hostId);
        void audit(
          "host_connect_policy_disconnect",
          `${pluginId} ended ${count} connection${count === 1 ? "" : "s"} to host ${hostId}${reason ? `: ${reason}` : ""}`,
          { success: true },
        );
        return count;
      },
    },

    folders: {
      ensure: guarded(null, () => "", writes.folders.ensure),
      removeEmpty: guarded(null, () => "", writes.folders.removeEmpty),
    },

    activity: {
      provide: (provider) => {
        if (!declared.includes("hosts:activity-provide")) {
          throw capabilityRefused(pluginId, "hosts:activity-provide");
        }
        const remove = provideActivity(
          pluginId,
          provider as Parameters<typeof provideActivity>[1],
        );
        void audit(
          "host_activity_provide",
          `${pluginId} stores recent activity`,
          {
            success: true,
          },
        );
        const drop = bag?.add(remove, "activity provider");
        return () => {
          drop?.();
          remove();
        };
      },
    },

    // Not audited: pollers call these on every sample.
    status: {
      provide: (provider) => {
        requireReadSync();
        if (!declared.includes("hosts:status-provide")) {
          throw capabilityRefused(pluginId, "hosts:status-provide");
        }
        const remove = provideHostStatus(pluginId, {
          start: () => provider.start(),
          stop: () => provider.stop(),
          get: (hostId) => provider.get(hostId),
          statusesFor: (userId, requested) =>
            provider.statusesFor(userId, requested ? [...requested] : null),
          refresh: (userId) => provider.refresh(userId),
          check: (hostId) => provider.check(hostId),
          reportLogin: (hostId, outcome) =>
            provider.reportLogin(hostId, outcome),
          registerPort: (type, resolve) => provider.registerPort(type, resolve),
          getIntervalSeconds: () => provider.getIntervalSeconds(),
          setIntervalSeconds: (seconds) => provider.setIntervalSeconds(seconds),
        });
        void audit("host_status_provide", `${pluginId} provides host status`, {
          success: true,
        });
        const drop = bag?.add(remove, "host status provider");
        return () => {
          drop?.();
          remove();
        };
      },
      get: async (hostId) => {
        await requireRead();
        return visibleHostStatus.get(hostId);
      },
      check: async (hostId) => {
        await requireRead();
        return visibleHostStatus.check(hostId);
      },
      reportLogin: (hostId, outcome) => {
        requireReadSync();
        visibleHostStatus.reportLogin(hostId, outcome);
      },
      registerPort: (connectionType, resolve) => {
        requireReadSync();
        const unregister = hostStatus.registerPort(connectionType, resolve);
        const drop = bag?.add(unregister, `status port for ${connectionType}`);
        return () => {
          drop?.();
          unregister();
        };
      },
    },
  };
}
