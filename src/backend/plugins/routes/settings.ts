// Admin, user and host settings of a plugin.

import type { AuthenticatedRequest } from "../../../types/index.js";
import { runAsActor } from "../actor.js";
import type { Request, RequestHandler, Response, Router } from "express";
import { databaseLogger } from "../../logging/logger.js";
import { createCurrentPluginRepository } from "../../database/repositories/factory.js";
import { getPluginRuntime } from "../runtime.js";
import {
  declaredFields,
  findField,
  getAllSettings,
  getSetting,
  setSetting,
  validateSettingsSave,
  type PluginSettingsScope,
} from "../settings.js";
import {
  applyListEdits,
  editProblem,
  type ListEdit,
} from "../../../types/settings-list-edits.js";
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
/** One settings request whose plugin was found and whose scope is checked. */
interface SettingsCall {
  req: Request;
  res: Response;
  userId: string;
  manifest: PluginManifest;
  scope: PluginSettingsScope;
  /** Null for the install, else the caller's or the host's id. */
  scopeId: string | null;
  isHostOwner: boolean;
}

/** Which keys of a save the caller may not write, and why. */
async function refusedKeys(
  { userId, manifest, scope, isHostOwner }: SettingsCall,
  keys: string[],
): Promise<Record<string, string>> {
  const errors: [string, string][] = [];
  for (const key of keys) {
    const field = findField(manifest, scope, key);
    if (!field) {
      errors.push([key, "Not a settings field this plugin declares"]);
    } else if (!(await canWriteField(userId, manifest, scope, field))) {
      errors.push([key, "You do not have permission to change this setting"]);
    } else if (scope === "host" && field.ownerOnly && !isHostOwner) {
      errors.push([key, "Only the host's owner can change this setting"]);
    }
  }
  return Object.fromEntries(errors);
}

/** Applies a body of values to one scope, collecting per-field errors. */
async function applySettings(
  call: SettingsCall,
  body: Record<string, unknown>,
): Promise<Record<string, string>> {
  const { userId, manifest, scope, scopeId } = call;
  const refused = await refusedKeys(call, Object.keys(body));
  if (Object.keys(refused).length > 0) return refused;
  const errors: Record<string, string> = {};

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

/** The keys an admin or user save writes, edited lists included. */
function writtenKeys(body: Record<string, unknown>): string[] {
  const { _edits, ...values } = body;
  return [
    ...Object.keys(values),
    ...(isPlainBody(_edits) ? Object.keys(_edits) : []),
  ];
}

/** The values of a save with each edited list made on what is stored now. */
async function withListEdits(
  { manifest, scope, scopeId }: SettingsCall,
  body: Record<string, unknown>,
): Promise<
  { values: Record<string, unknown> } | { errors: Record<string, string> }
> {
  const { _edits, ...values } = body;
  if (_edits === undefined) return { values };
  if (!isPlainBody(_edits)) {
    return { errors: { _edits: "Edits must be an object of list edits" } };
  }
  const problems: [string, string][] = [];
  for (const [key, edit] of Object.entries(_edits)) {
    const problem = Object.hasOwn(values, key)
      ? "In both values and edits"
      : editProblem(edit);
    if (problem) problems.push([key, problem]);
  }
  if (problems.length > 0) return { errors: Object.fromEntries(problems) };

  const now: [string, unknown][] = [];
  for (const key of Object.keys(_edits)) {
    now.push([key, await getSetting(manifest, scope, scopeId, key)]);
  }
  const edited = applyListEdits(
    declaredFields(manifest, scope),
    Object.fromEntries(now),
    _edits as Record<string, ListEdit>,
  );
  if ("errors" in edited) return edited;
  return { values: { ...values, ...edited.values } };
}

/** The last admin or user save of each plugin and scope still running. */
const saving = new Map<string, Promise<unknown>>();

/**
 * An admin or user save. One at a time per plugin and scope, so two list
 * edits sent at once cannot drop each other's items.
 */
async function saveSettings(
  call: SettingsCall,
): Promise<Record<string, string>> {
  const body = call.req.body as Record<string, unknown>;
  // Checked before anything is read for an edit.
  const refused = await refusedKeys(call, writtenKeys(body));
  if (Object.keys(refused).length > 0) return refused;

  const queue = `${call.manifest.id}\n${call.scope}\n${call.scopeId}`;
  const turn = (saving.get(queue) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const made = await withListEdits(call, body);
      return "errors" in made ? made.errors : applySettings(call, made.values);
    });
  saving.set(queue, turn);
  try {
    return await turn;
  } finally {
    if (saving.get(queue) === turn) saving.delete(queue);
  }
}

/**
 * A settings route of one scope. Checks the host id, the body, the plugin and
 * the caller's access to the host, then runs `write` when there is one, and
 * answers with the settings as they are now. `write` returns the fields that
 * were refused, or null when it already answered.
 */
function settingsRoute(
  scope: PluginSettingsScope,
  write?: (call: SettingsCall) => Promise<Record<string, string> | null>,
): RequestHandler {
  return async (req, res) => {
    const pluginId = String(req.params.id);
    const userId = (req as unknown as AuthenticatedRequest).userId as string;
    const hostId = scope === "host" ? Number(req.params.hostId) : null;
    if (hostId !== null && (!Number.isInteger(hostId) || hostId <= 0)) {
      res.status(400).json({ error: "Invalid host ID" });
      return;
    }
    if (write && !isPlainBody(req.body)) {
      res.status(400).json({ error: "Body must be an object of settings" });
      return;
    }

    try {
      const manifest = await loadManifestForSettings(pluginId);
      if (!manifest) {
        res.status(404).json({ error: "No such plugin" });
        return;
      }

      let isHostOwner = false;
      if (hostId !== null) {
        const access = await permissionManager.canAccessHost(
          userId,
          hostId,
          "edit",
        );
        if (!access.hasAccess) {
          res.status(403).json({ error: "Access denied to host" });
          return;
        }
        isHostOwner = access.isOwner === true;
      }

      const scopeId =
        hostId !== null ? String(hostId) : scope === "user" ? userId : null;
      if (write) {
        const errors = await write({
          req,
          res,
          userId,
          manifest,
          scope,
          scopeId,
          isHostOwner,
        });
        if (!errors) return;
        if (Object.keys(errors).length > 0) {
          res
            .status(400)
            .json({ error: "Some settings were rejected", errors });
          return;
        }
      }

      const values = await getAllSettings(manifest, scope, scopeId, {
        redactSecrets: true,
      });
      res.json({ id: pluginId, ...(hostId !== null && { hostId }), values });
    } catch (error) {
      const verb = write ? "update" : "read";
      databaseLogger.error(
        `Failed to ${verb} ${scope} settings for plugin ${pluginId}`,
        error,
        { operation: write ? "plugin_settings_write" : "plugin_settings_read" },
      );
      res
        .status(500)
        .json({ error: `Failed to ${verb} the plugin's settings` });
    }
  };
}

async function writeAdminSettings(call: SettingsCall) {
  const { req, userId, manifest } = call;
  const errors = await saveSettings(call);
  if (Object.keys(errors).length > 0) return errors;
  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action: "update_plugin_settings",
    resourceType: "setting",
    resourceId: String(req.params.id),
    resourceName: manifest.name,
    // Keys only: a value here could be the secret we just encrypted.
    details: JSON.stringify({ scope: "admin", keys: writtenKeys(req.body) }),
    ipAddress,
    userAgent,
    success: true,
  });
  return errors;
}

async function writeHostSettings(call: SettingsCall) {
  const { req, res, manifest } = call;
  const pluginId = String(req.params.id);
  const hostId = Number(call.scopeId);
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
      if (sendHostLocked(res, error)) return null;
      throw error;
    }
  }

  const errors = await applySettings(call, written);
  if (Object.keys(errors).length > 0) return errors;

  const { touchHost } = await import("../../hosts/host-plugin-settings.js");
  await touchHost(hostId);
  // A value set here is the host's own; a key in _inherit follows the host
  // defaults again.
  const { changeHostOverrides } =
    await import("../../hosts/defaults/overrides.js");
  await changeHostOverrides([hostId], {
    own: Object.keys(written).map((key) => [pluginId, key]),
    inherit: inherit.map((key) => [pluginId, key]),
  });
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
    settingsRoute("admin"),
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
   *       clear a key it was never shown. `_edits` adds or removes single items
   *       of list fields, as { key: { add, remove } }, on the value stored
   *       then; a key may not also be in the body.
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
    settingsRoute("admin", writeAdminSettings),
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
  router.get("/:id/settings/user", authenticateJWT, settingsRoute("user"));

  /**
   * @openapi
   * /plugins/{id}/settings/user:
   *   put:
   *     summary: Update the caller's own settings for a plugin
   *     description: Writes user-scope values for the authenticated user. The scope is always the caller, so one user can never write another's settings. `_edits` adds or removes single items of list fields, as on the admin route.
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
    settingsRoute("user", saveSettings),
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
    settingsRoute("host"),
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
    settingsRoute("host", writeHostSettings),
  );
}
