import { reorderHandler } from "../../http/reorder.js";
import {
  credentialStorageAllowed,
  sendCredentialStorageOff,
  storedSecretFields,
} from "../credential-storage.js";
import {
  changeHostOverrides,
  type OverrideChange,
} from "../defaults/overrides.js";
import { recompute } from "../defaults/recompute.js";
import { normalizeHostLookFields } from "../host-normalizers.js";
import { splitDefaultKey } from "../../../types/host-defaults.js";

import type { AuthenticatedRequest } from "../../../types/index.js";
import type { Request, RequestHandler, Response, Router } from "express";
import { sshLogger } from "../../logging/logger.js";
import { createCurrentHostRepository } from "../../database/repositories/factory.js";
import { followHostWrite } from "../follow-host-write.js";
import { validateParentHostId } from "../host-parent-validation.js";
import { assertHostsUnlocked, sendHostLocked } from "../locks.js";

import { setHostPluginEnabled } from "../host-plugin-settings.js";
import {
  applyBulkEdit,
  BulkEditInputError,
  readBulkChanges,
  readBulkHostIds,
} from "../bulk-edit.js";
import { getRequestMeta } from "../../audit/audit-logger.js";
import { notifyStatsHostUpdated } from "./host-request.js";

export function readAddTags(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
    return null;
  }
  const tags: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") return null;
    const tag = raw.trim();
    if (!tag || tag.length > 100 || tag.includes(",")) return null;
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

export function registerHostBulkRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
  requireEditPermission: RequestHandler,
  requireDataAccess: RequestHandler,
): void {
  /**
   * @openapi
   * /host/bulk-import:
   *   post:
   *     summary: Bulk import SSH hosts
   *     description: Bulk imports multiple SSH hosts.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hosts:
   *                 type: array
   *                 items:
   *                   type: object
   *     responses:
   *       200:
   *         description: Import completed.
   *       400:
   *         description: Invalid request body.
   */

  /**
   * @swagger
   * /host/bulk-update:
   *   patch:
   *     summary: Bulk update partial fields on multiple SSH hosts
   *     tags: [SSH]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostIds:
   *                 type: array
   *                 items:
   *                   type: number
   *               updates:
   *                 type: object
   *                 description: Partial fields to apply. Setting folder clears parentHostId and vice versa, since a host is either in a folder or nested under a parent host.
   *                 properties:
   *                   folder:
   *                     type: string
   *                   parentHostId:
   *                     type: integer
   *                     nullable: true
   *                   statusCheckEnabled:
   *                     type: boolean
   *                   color:
   *                     type: string
   *                     nullable: true
   *                     description: A hex tag color like "#ef4444", or null for none.
   *                   pin:
   *                     type: boolean
   *                   addTags:
   *                     type: array
   *                     description: Tags to add to each host. Tags a host already has are kept once.
   *                     items:
   *                       type: string
   *                   pluginEnable:
   *                     type: object
   *                     description: Plugin id to on or off, for each plugin that declares a host enable switch.
   *                     additionalProperties:
   *                       type: boolean
   *                   resetDefaults:
   *                     type: object
   *                     description: Hands keys back to the host defaults. `all`, or `namespaces` ("core" or a plugin id), or `keys` as "namespace.key".
   *                     properties:
   *                       all:
   *                         type: boolean
   *                       namespaces:
   *                         type: array
   *                         items:
   *                           type: string
   *                       keys:
   *                         type: array
   *                         items:
   *                           type: string
   *     responses:
   *       200:
   *         description: Bulk update completed.
   *       400:
   *         description: Invalid request body.
   */
  router.patch(
    "/bulk-update",
    authenticateJWT,
    requireEditPermission,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const { hostIds, updates } = req.body;

      if (!Array.isArray(hostIds) || hostIds.length === 0) {
        return res
          .status(400)
          .json({ error: "hostIds array is required and must not be empty" });
      }
      if (
        !credentialStorageAllowed() &&
        updates &&
        typeof updates === "object" &&
        storedSecretFields("ssh_data", updates).length > 0
      ) {
        return sendCredentialStorageOff(res);
      }

      if (hostIds.length > 1000) {
        return res
          .status(400)
          .json({ error: "Maximum 1000 hosts allowed per bulk update" });
      }

      if (
        !updates ||
        typeof updates !== "object" ||
        Object.keys(updates).length === 0
      ) {
        return res.status(400).json({
          error:
            "updates object is required and must contain at least one field",
        });
      }

      let addTags: string[] | null = null;
      if (updates.addTags !== undefined) {
        addTags = readAddTags(updates.addTags);
        if (!addTags) {
          return res.status(400).json({
            error:
              "addTags must be up to 50 non-empty tags of at most 100 characters",
          });
        }
      }

      try {
        const hostRepository = createCurrentHostRepository();
        const ownedHosts = await hostRepository.listBulkUpdateState(
          userId,
          hostIds,
        );

        const ownedIds = ownedHosts.map((h) => h.id);
        // Pins stay the user's own on a managed host.
        if (Object.keys(updates).some((key) => key !== "pin")) {
          try {
            assertHostsUnlocked(ownedIds);
          } catch (error) {
            if (sendHostLocked(res, error)) return;
            throw error;
          }
        }
        const unauthorizedIds = hostIds.filter(
          (id: number) => !ownedIds.includes(id),
        );

        if (ownedIds.length === 0) {
          return res.status(404).json({ error: "No matching hosts found" });
        }

        const errors: string[] = [];
        if (unauthorizedIds.length > 0) {
          errors.push(
            `${unauthorizedIds.length} host(s) not found or not owned`,
          );
        }

        const simpleUpdates: Record<string, unknown> = {};
        if (typeof updates.pin === "boolean") simpleUpdates.pin = updates.pin;
        if (typeof updates.folder === "string") {
          simpleUpdates.folder = updates.folder || null;
          // Folder placement and parent-host placement are mutually
          // exclusive -- assigning a folder (including moving to root, an
          // empty folder) clears any parent host, matching the single-host
          // update route's behavior.
          simpleUpdates.parentHostId = null;
        }
        if (updates.parentHostId !== undefined) {
          if (updates.parentHostId === null) {
            simpleUpdates.parentHostId = null;
          } else {
            const numericParentHostId = Number(updates.parentHostId);
            if (!Number.isInteger(numericParentHostId)) {
              return res.status(400).json({ error: "Invalid parent host" });
            }
            const parentError = await validateParentHostId(
              userId,
              ownedIds,
              numericParentHostId,
            );
            if (parentError) {
              return res.status(400).json({ error: parentError });
            }
            simpleUpdates.parentHostId = numericParentHostId;
            simpleUpdates.folder = null;
          }
        }
        if (typeof updates.statusCheckEnabled === "boolean")
          simpleUpdates.statusCheckEnabled = updates.statusCheckEnabled;
        Object.assign(
          simpleUpdates,
          normalizeHostLookFields({ color: updates.color }),
        );

        if (Object.keys(simpleUpdates).length > 0) {
          await hostRepository.updateManyForUser(
            userId,
            ownedIds,
            simpleUpdates,
          );
        }
        if (addTags) {
          for (const host of ownedHosts) {
            const current = (host.tags ?? "").split(",").filter(Boolean);
            const merged = [...new Set([...current, ...addTags])];
            if (merged.length === current.length) continue;
            await hostRepository.updateManyForUser(userId, [host.id], {
              tags: merged.join(","),
            });
          }
        }
        if (typeof updates.statusCheckEnabled === "boolean") {
          await changeHostOverrides(ownedIds, {
            own: [["core", "statusCheckEnabled"]],
          });
        }
        if (simpleUpdates.folder) {
          for (const id of ownedIds) {
            await followHostWrite(userId, id, simpleUpdates.folder as string);
          }
        }
        if ("folder" in simpleUpdates || "parentHostId" in simpleUpdates) {
          void recompute({ userIds: [userId] }).catch(() => {});
        }

        // Each plugin's own host switch, by plugin id: the field its manifest
        // names in contributes.settings.host.enableKey.
        if (updates.pluginEnable && typeof updates.pluginEnable === "object") {
          for (const [pluginId, enabled] of Object.entries(
            updates.pluginEnable as Record<string, unknown>,
          )) {
            if (typeof enabled !== "boolean") continue;
            const result = await setHostPluginEnabled(
              pluginId,
              ownedIds,
              enabled,
              userId,
            );
            if (result === "missing") {
              errors.push(`Plugin ${pluginId} has no host switch`);
            } else if (result === "forbidden") {
              errors.push(`You may not change the ${pluginId} host switch`);
            }
          }
        }

        const reset = readDefaultsReset(updates.resetDefaults);
        if (reset) await changeHostOverrides(ownedIds, reset);

        return res.json({
          updated: ownedIds.length,
          failed: unauthorizedIds.length,
          errors,
        });
      } catch (error) {
        sshLogger.error("Failed to bulk update hosts:", error);
        return res.status(500).json({ error: "Failed to bulk update hosts" });
      }
    },
  );

  /**
   * @openapi
   * /host/bulk-edit:
   *   post:
   *     summary: Change the same settings on many hosts
   *     description: Each host is saved like a single edit, so locks, access and host defaults apply, and the answer says per host whether it worked. A key left out of changes keeps what each host has. Changing sign in settings needs ownership of the host.
   *     tags: [SSH]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [hostIds, changes]
   *             properties:
   *               hostIds:
   *                 type: array
   *                 maxItems: 1000
   *                 items:
   *                   type: integer
   *               changes:
   *                 type: object
   *                 properties:
   *                   credentialId:
   *                     type: integer
   *                   username:
   *                     type: string
   *                   port:
   *                     type: integer
   *                   jumpHosts:
   *                     type: array
   *                     items:
   *                       type: object
   *                       properties:
   *                         hostId:
   *                           type: integer
   *                   keepaliveInterval:
   *                     type: integer
   *                   keepaliveCountMax:
   *                     type: integer
   *                   allowLegacyAlgorithms:
   *                     type: boolean
   *                   agentForwarding:
   *                     type: boolean
   *                   forceKeyboardInteractive:
   *                     type: boolean
   *                   statusCheckEnabled:
   *                     type: boolean
   *                   careful:
   *                     type: boolean
   *                     description: Marks a host to be careful with. The apps show it and ask before risky actions. It is not a permission.
   *                   statusCheckInterval:
   *                     type: integer
   *                     nullable: true
   *                   pluginSettings:
   *                     type: object
   *                     description: Plugin id to host setting values, such as the terminal theme and font size.
   *                     additionalProperties:
   *                       type: object
   *     responses:
   *       200:
   *         description: A result for each host, with updated and failed counts.
   *       400:
   *         description: Invalid request body.
   *       403:
   *         description: A referenced credential, jump host or setting is not available.
   */
  router.post(
    "/bulk-edit",
    authenticateJWT,
    requireEditPermission,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      try {
        const results = await applyBulkEdit({
          userId,
          hostIds: readBulkHostIds(req.body?.hostIds),
          changes: readBulkChanges(req.body?.changes),
          requestMeta: getRequestMeta(req),
        });
        const saved = results.filter((result) => result.ok);
        res.json({
          results,
          updated: saved.length,
          failed: results.length - saved.length,
        });
        for (const { hostId } of saved) {
          notifyStatsHostUpdated(hostId, userId, "host_bulk_edit");
        }
      } catch (error) {
        if (error instanceof BulkEditInputError) {
          return res.status(error.status).json({ error: error.message });
        }
        sshLogger.error("Failed to bulk edit hosts:", error);
        res.status(500).json({ error: "Failed to edit the hosts" });
      }
    },
  );

  /**
   * @openapi
   * /host/reorder:
   *   put:
   *     summary: Reorder hosts
   *     description: Sets a manual sortOrder for multiple hosts within the same folder, used by drag-to-reorder in the sidebar's manual sort mode.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               positions:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     id:
   *                       type: integer
   *                     sortOrder:
   *                       type: integer
   *     responses:
   *       200:
   *         description: Hosts reordered successfully.
   *       400:
   *         description: Invalid positions array.
   *       500:
   *         description: Failed to reorder hosts.
   */
  router.put(
    "/reorder",
    authenticateJWT,
    requireEditPermission,
    requireDataAccess,
    reorderHandler("hosts", sshLogger, (userId, positions) =>
      createCurrentHostRepository().reorderForUser(userId, positions),
    ),
  );
}

/** A resetDefaults body as an override change, or null when there is none. */
export function readDefaultsReset(raw: unknown): OverrideChange | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const strings = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  const change: OverrideChange = {
    inheritAll: source.all === true,
    inheritNamespaces: strings(source.namespaces),
    inherit: strings(source.keys).map(splitDefaultKey),
  };
  return change.inheritAll ||
    change.inheritNamespaces!.length > 0 ||
    change.inherit!.length > 0
    ? change
    : null;
}
