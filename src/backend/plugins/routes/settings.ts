// Admin, user and host settings of a plugin.

import type { AuthenticatedRequest } from "../../../types/index.js";
import { runAsActor } from "../actor.js";
import { type Request, type Response, type Router } from "express";
import { databaseLogger } from "../../logging/logger.js";
import { createCurrentPluginRepository } from "../../database/repositories/factory.js";
import { getPluginRuntime } from "../index.js";
import {
  findField,
  getAllSettings,
  setSetting,
  validateSettingsSave,
  type PluginSettingsScope,
} from "../settings.js";
import { assertHostsUnlocked, sendHostLocked } from "../../hosts/locks.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import type { PluginManifest, PluginSettingsField } from "../sdk/manifest.js";
import {
  isPlainBody,
  authenticateJWT,
  permissionManager,
  requireManagePlugins,
} from "./shared.js";

/**
 * Loads a plugin's manifest for the settings routes.
 *
 * Read from the loader rather than the database row so the fields a request is
 * validated against are the ones the running build declares.
 */
async function loadManifestForSettings(
  pluginId: string,
): Promise<PluginManifest | null> {
  const { loader } = getPluginRuntime();
  const live = loader.get(pluginId);
  if (live?.manifest) return live.manifest;

  const record = await createCurrentPluginRepository().findById(pluginId);
  if (!record) return null;
  try {
    return JSON.parse(record.manifestJson) as PluginManifest;
  } catch {
    return null;
  }
}
/** Whether the caller may write a given field. See settings-access.ts. */
async function canWriteField(
  userId: string,
  manifest: PluginManifest,
  scope: PluginSettingsScope,
  field: PluginSettingsField,
): Promise<boolean> {
  const { canWriteSettingField } = await import("../settings-access.js");
  return canWriteSettingField(userId, manifest, scope, field);
}
/** Applies a body of values to one scope, collecting per-field errors. */
async function applySettings(
  userId: string,
  manifest: PluginManifest,
  scope: PluginSettingsScope,
  scopeId: string | null,
  body: Record<string, unknown>,
  options: { isHostOwner?: boolean } = {},
): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};

  for (const [key] of Object.entries(body)) {
    const field = findField(manifest, scope, key);
    if (!field) {
      errors[key] = "Not a settings field this plugin declares";
      continue;
    }
    if (!(await canWriteField(userId, manifest, scope, field))) {
      errors[key] = "You do not have permission to change this setting";
      continue;
    }
    if (scope === "host" && field.ownerOnly && !options.isHostOwner) {
      errors[key] = "Only the host's owner can change this setting";
    }
  }
  if (Object.keys(errors).length > 0) return errors;

  // The plugin's own checks see the whole save before anything is written.
  const rejected = await runAsActor(userId, "request", () =>
    validateSettingsSave(manifest.id, scope, scopeId, body),
  );
  if (Object.keys(rejected).length > 0) return rejected;

  for (const [key, value] of Object.entries(body)) {
    const error = await setSetting(manifest, scope, scopeId, key, value);
    if (error) errors[key] = error;
  }

  return errors;
}

export function registerSettingsRoutes(router: Router): void {
  /**
   * @openapi
   * /plugins/{id}/settings/admin:
   *   get:
   *     summary: Read a plugin's install-wide settings
   *     description: >
   *       Returns every admin-scope field the plugin declares, with stored values
   *       over declared defaults. Secret fields come back as { set: boolean } and
   *       never carry their value, so a browser can render "configured" without
   *       ever holding the secret.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The plugin's admin settings.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin.
   */
  router.get(
    "/:id/settings/admin",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      try {
        const manifest = await loadManifestForSettings(pluginId);
        if (!manifest) {
          res.status(404).json({ error: "No such plugin" });
          return;
        }
        const values = await getAllSettings(manifest, "admin", null, {
          redactSecrets: true,
        });
        res.json({ id: pluginId, values });
      } catch (error) {
        databaseLogger.error(
          `Failed to read admin settings for plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_settings_read" },
        );
        res.status(500).json({ error: "Failed to read the plugin's settings" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/settings/admin:
   *   put:
   *     summary: Update a plugin's install-wide settings
   *     description: >
   *       Writes the given keys. Every value is validated against the field the
   *       manifest declares, and a key the manifest never declared is rejected
   *       rather than stored. Validation failures come back per field so a form
   *       can show every problem at once. Sending a secret field back as
   *       { set: true } leaves the stored value alone, so saving a form does not
   *       clear a key it was never shown.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *     responses:
   *       200:
   *         description: The updated settings.
   *       400:
   *         description: One or more fields were rejected.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       404:
   *         description: No such plugin.
   */
  router.put(
    "/:id/settings/admin",
    authenticateJWT,
    requireManagePlugins,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const userId = (req as AuthenticatedRequest).userId as string;

      if (!isPlainBody(req.body)) {
        res.status(400).json({ error: "Body must be an object of settings" });
        return;
      }

      try {
        const manifest = await loadManifestForSettings(pluginId);
        if (!manifest) {
          res.status(404).json({ error: "No such plugin" });
          return;
        }

        const errors = await applySettings(
          userId,
          manifest,
          "admin",
          null,
          req.body,
        );
        if (Object.keys(errors).length > 0) {
          res
            .status(400)
            .json({ error: "Some settings were rejected", errors });
          return;
        }

        const { ipAddress, userAgent } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "update_plugin_settings",
          resourceType: "setting",
          resourceId: pluginId,
          resourceName: manifest.name,
          // Keys only: a value here could be the secret we just encrypted.
          details: JSON.stringify({
            scope: "admin",
            keys: Object.keys(req.body),
          }),
          ipAddress,
          userAgent,
          success: true,
        });

        const values = await getAllSettings(manifest, "admin", null, {
          redactSecrets: true,
        });
        res.json({ id: pluginId, values });
      } catch (error) {
        databaseLogger.error(
          `Failed to update admin settings for plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_settings_write" },
        );
        res
          .status(500)
          .json({ error: "Failed to update the plugin's settings" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/settings/user:
   *   get:
   *     summary: Read the caller's own settings for a plugin
   *     description: Returns every user-scope field the plugin declares for the authenticated user. The scope is always the caller, never a user id from the request.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The caller's settings for this plugin.
   *       404:
   *         description: No such plugin.
   */
  router.get(
    "/:id/settings/user",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const userId = (req as AuthenticatedRequest).userId as string;

      try {
        const manifest = await loadManifestForSettings(pluginId);
        if (!manifest) {
          res.status(404).json({ error: "No such plugin" });
          return;
        }
        const values = await getAllSettings(manifest, "user", userId, {
          redactSecrets: true,
        });
        res.json({ id: pluginId, values });
      } catch (error) {
        databaseLogger.error(
          `Failed to read user settings for plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_settings_read" },
        );
        res.status(500).json({ error: "Failed to read the plugin's settings" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/settings/user:
   *   put:
   *     summary: Update the caller's own settings for a plugin
   *     description: Writes user-scope values for the authenticated user. The scope is always the caller, so one user can never write another's settings.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *     responses:
   *       200:
   *         description: The updated settings.
   *       400:
   *         description: One or more fields were rejected.
   *       404:
   *         description: No such plugin.
   */
  router.put(
    "/:id/settings/user",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const userId = (req as AuthenticatedRequest).userId as string;

      if (!isPlainBody(req.body)) {
        res.status(400).json({ error: "Body must be an object of settings" });
        return;
      }

      try {
        const manifest = await loadManifestForSettings(pluginId);
        if (!manifest) {
          res.status(404).json({ error: "No such plugin" });
          return;
        }

        const errors = await applySettings(
          userId,
          manifest,
          "user",
          userId,
          req.body,
        );
        if (Object.keys(errors).length > 0) {
          res
            .status(400)
            .json({ error: "Some settings were rejected", errors });
          return;
        }

        const values = await getAllSettings(manifest, "user", userId, {
          redactSecrets: true,
        });
        res.json({ id: pluginId, values });
      } catch (error) {
        databaseLogger.error(
          `Failed to update user settings for plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_settings_write" },
        );
        res
          .status(500)
          .json({ error: "Failed to update the plugin's settings" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/settings/host/{hostId}:
   *   get:
   *     summary: Read a plugin's settings for one host
   *     description: Returns every host-scope field the plugin declares for that host. Requires edit access to the host, the same check the host editor itself uses.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The plugin's settings for that host.
   *       400:
   *         description: Invalid host id.
   *       403:
   *         description: No edit access to that host.
   *       404:
   *         description: No such plugin.
   */
  router.get(
    "/:id/settings/host/:hostId",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const userId = (req as AuthenticatedRequest).userId as string;
      const hostId = Number(req.params.hostId);

      if (!Number.isInteger(hostId) || hostId <= 0) {
        res.status(400).json({ error: "Invalid host ID" });
        return;
      }

      try {
        const manifest = await loadManifestForSettings(pluginId);
        if (!manifest) {
          res.status(404).json({ error: "No such plugin" });
          return;
        }

        const access = await permissionManager.canAccessHost(
          userId,
          hostId,
          "edit",
        );
        if (!access.hasAccess) {
          res.status(403).json({ error: "Access denied to host" });
          return;
        }

        const values = await getAllSettings(manifest, "host", hostId, {
          redactSecrets: true,
        });
        res.json({ id: pluginId, hostId, values });
      } catch (error) {
        databaseLogger.error(
          `Failed to read host settings for plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_settings_read" },
        );
        res.status(500).json({ error: "Failed to read the plugin's settings" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/settings/host/{hostId}:
   *   put:
   *     summary: Update a plugin's settings for one host
   *     description: Writes host-scope values. Requires edit access to the host, so a user who may only connect to a shared host cannot change how a plugin treats it. A value written here becomes the host's own rather than following the host defaults; list keys in `_inherit` to hand them back to the defaults.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *     responses:
   *       200:
   *         description: The updated settings.
   *       400:
   *         description: Invalid host id, or one or more fields were rejected.
   *       403:
   *         description: No edit access to that host.
   *       404:
   *         description: No such plugin.
   */
  router.put(
    "/:id/settings/host/:hostId",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const userId = (req as AuthenticatedRequest).userId as string;
      const hostId = Number(req.params.hostId);

      if (!Number.isInteger(hostId) || hostId <= 0) {
        res.status(400).json({ error: "Invalid host ID" });
        return;
      }
      if (!isPlainBody(req.body)) {
        res.status(400).json({ error: "Body must be an object of settings" });
        return;
      }

      try {
        const manifest = await loadManifestForSettings(pluginId);
        if (!manifest) {
          res.status(404).json({ error: "No such plugin" });
          return;
        }

        const access = await permissionManager.canAccessHost(
          userId,
          hostId,
          "edit",
        );
        if (!access.hasAccess) {
          res.status(403).json({ error: "Access denied to host" });
          return;
        }

        const { _inherit: inheritRaw, ...written } = req.body as Record<
          string,
          unknown
        >;
        const inherit = Array.isArray(inheritRaw)
          ? inheritRaw.filter((key): key is string => typeof key === "string")
          : [];
        // A managed host keeps its settings; only personal ones stay per user.
        const changesShared = [...Object.keys(written), ...inherit].some(
          (key) => !findField(manifest, "host", key)?.personal,
        );
        if (changesShared) {
          try {
            assertHostsUnlocked([hostId]);
          } catch (error) {
            if (sendHostLocked(res, error)) return;
            throw error;
          }
        }
        const errors = await applySettings(
          userId,
          manifest,
          "host",
          String(hostId),
          written,
          { isHostOwner: access.isOwner === true },
        );
        if (Object.keys(errors).length > 0) {
          res
            .status(400)
            .json({ error: "Some settings were rejected", errors });
          return;
        }
        const { touchHost } =
          await import("../../hosts/host-plugin-settings.js");
        await touchHost(hostId);
        // A value set here is the host's own; a key in _inherit follows the
        // host defaults again.
        const { changeHostOverrides } =
          await import("../../hosts/defaults/overrides.js");
        await changeHostOverrides([hostId], {
          own: Object.keys(written).map((key) => [pluginId, key]),
          inherit: inherit.map((key) => [pluginId, key]),
        });

        const values = await getAllSettings(manifest, "host", hostId, {
          redactSecrets: true,
        });
        res.json({ id: pluginId, hostId, values });
      } catch (error) {
        databaseLogger.error(
          `Failed to update host settings for plugin ${pluginId}`,
          error instanceof Error ? error : new Error(String(error)),
          { operation: "plugin_settings_write" },
        );
        res
          .status(500)
          .json({ error: "Failed to update the plugin's settings" });
      }
    },
  );
}
