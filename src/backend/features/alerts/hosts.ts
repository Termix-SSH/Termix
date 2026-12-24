/** What alerts need to know about hosts, and the changed host key alert. */

import { createHash } from "node:crypto";
import type { PluginNotifyHub } from "../../plugins/sdk/backend.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import { sha256Fingerprint } from "../../hosts/known-hosts.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import type { MaintenanceDeps } from "./maintenance.js";
import type { AlertsRepository } from "./repository.js";
import type { TimedRepository } from "./timed-repository.js";

const hosts = () => createCurrentHostResolutionRepository();

/** Which hosts someone may edit. */
export async function editableBy(
  userId: string,
): Promise<(hostId: number) => boolean> {
  const access =
    await PermissionManager.getInstance().hostAccessChecker(userId);
  return (hostId) => access(hostId, "edit").hasAccess;
}

export function createMaintenanceDeps(
  repository: TimedRepository,
): MaintenanceDeps {
  return {
    repository,
    editableBy,
    hosts: (ids) => hosts().listHostPlacements(ids),
    async usernames(ids) {
      const users = await createCurrentUserRepository().listByIds(ids);
      return new Map(users.map((user) => [user.id, user.username]));
    },
  };
}

const problemKey = (hostId: number) => `host-key:${hostId}`;

export function createHostKeyAlerts(
  repository: AlertsRepository,
  hub: PluginNotifyHub,
) {
  return {
    /** The host answered with another key. Once for each change. */
    async changed(payload: unknown): Promise<void> {
      const { hostId, oldFingerprint, newFingerprint } = payload as {
        hostId: number;
        oldFingerprint: string;
        newFingerprint: string;
      };
      const host = await hosts().findHostPlacement(hostId);
      if (!host) return;
      const change = createHash("sha256")
        .update(`${oldFingerprint}:${newFingerprint}`)
        .digest("hex")
        .slice(0, 32);
      const dedupeKey = `host-key:${hostId}:${change}`;
      if (await repository.hasItemWithKey(host.ownerId, dedupeKey)) return;
      const name = host.name || host.ip;
      await hub.deliver({
        source: "hosts",
        recipients: [host.ownerId],
        notification: {
          title: `The host key of ${name} changed`,
          body: [
            `${name} answered with a different host key. Someone may be in between, or the server was reinstalled.`,
            `Old: ${sha256Fingerprint(oldFingerprint)}`,
            `New: ${sha256Fingerprint(newFingerprint)}`,
          ].join("\n"),
          severity: "critical",
          category: "hosts.key_changed",
          dedupeKey,
          context: { hostId, hostName: name, problemKey: problemKey(hostId) },
        },
      });
    },

    /** The new key was accepted. */
    async accepted(payload: unknown): Promise<void> {
      const { hostId } = payload as { hostId: number };
      await repository.resolveEverywhere(problemKey(hostId));
    },
  };
}
