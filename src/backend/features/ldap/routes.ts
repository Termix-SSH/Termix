import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import { logAndFail } from "../shared/responses.js";
import { ConfigError, mergeConfig } from "./config.js";
import { identityProvider } from "./login.js";
import type { ProviderStore } from "./providers.js";
import { testDirectory } from "./test-connection.js";
import type { ProviderRow } from "./types.js";

function fail(
  ctx: FeatureContext,
  res: Response,
  message: string,
  error: unknown,
) {
  if (error instanceof ConfigError) {
    res.status(400).json({ error: error.message });
    return;
  }
  logAndFail(ctx, res, message, error);
}

const MAX_NAME = 200;

function nameFrom(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) throw new ConfigError("Provider name is required");
  if (name.length > MAX_NAME)
    throw new ConfigError("Provider name is too long");
  return name;
}

export function registerLdapRoutes(
  router: Router,
  ctx: FeatureContext,
  store: ProviderStore,
): void {
  const manage = ctx.rbac.require("manage") as never;

  async function present(row: ProviderRow) {
    const { bindPassword, ...config } = (await store.parseConfig(
      row.config,
    )) as unknown as Record<string, unknown>;
    return {
      id: row.id,
      name: row.name,
      enabled: !!row.enabled,
      displayOrder: row.displayOrder,
      config,
      hasBindPassword: typeof bindPassword === "string" && !!bindPassword,
    };
  }

  /**
   * @openapi
   * /plugin-api/ldap/providers:
   *   get:
   *     summary: List LDAP directories
   *     description: Every configured LDAP directory. The bind password is never sent, only whether one is set. Needs ldap.manage.
   *     tags:
   *       - LDAP
   *     responses:
   *       200:
   *         description: Directories.
   *       403:
   *         description: Missing permission.
   */
  router.get("/providers", manage, async (_req: Request, res: Response) => {
    try {
      const rows = await store.listRows();
      res.json({ providers: await Promise.all(rows.map(present)) });
    } catch (error) {
      fail(ctx, res, "Failed to list LDAP providers", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/ldap/providers:
   *   post:
   *     summary: Add an LDAP directory
   *     description: Needs ldap.manage.
   *     tags:
   *       - LDAP
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               enabled:
   *                 type: boolean
   *               config:
   *                 type: object
   *     responses:
   *       201:
   *         description: Directory added.
   *       400:
   *         description: Missing or bad fields.
   *       403:
   *         description: Missing permission.
   */
  router.post("/providers", manage, async (req: Request, res: Response) => {
    try {
      const {
        name,
        enabled = true,
        displayOrder = 0,
        config = {},
      } = req.body ?? {};
      const row = await store.create({
        name: nameFrom(name),
        enabled: !!enabled,
        displayOrder: Number(displayOrder) || 0,
        config: { ...(await mergeConfig(null, config)) },
      });
      await ctx.audit.record({
        action: "ldap_provider_create",
        resourceType: "ldap_provider",
        resourceId: String(row.id),
        resourceName: row.name,
        success: true,
      });
      res.status(201).json(await present(row));
    } catch (error) {
      fail(ctx, res, "Failed to create LDAP provider", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/ldap/providers/{id}:
   *   put:
   *     summary: Update an LDAP directory
   *     description: Config fields are merged over the stored ones. An empty bind password keeps the stored one, unless the server or its security settings change. Needs ldap.manage.
   *     tags:
   *       - LDAP
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               enabled:
   *                 type: boolean
   *               displayOrder:
   *                 type: integer
   *               config:
   *                 type: object
   *                 description: The same fields as when creating one
   *     responses:
   *       200:
   *         description: Directory updated.
   *       400:
   *         description: Missing or bad fields.
   *       403:
   *         description: Missing permission.
   *       404:
   *         description: Directory not found.
   */
  router.put("/providers/:id", manage, async (req: Request, res: Response) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      const row = Number.isInteger(id) ? await store.findRow(id) : null;
      if (!row) {
        res.status(404).json({ error: "Provider not found" });
        return;
      }
      const { name, enabled, displayOrder, config } = req.body ?? {};
      const values: Parameters<ProviderStore["update"]>[1] = {};
      if (name !== undefined) values.name = nameFrom(name);
      if (enabled !== undefined) values.enabled = !!enabled;
      if (displayOrder !== undefined) {
        values.displayOrder = Number(displayOrder) || 0;
      }
      if (config !== undefined) {
        values.config = {
          ...(await mergeConfig(await store.parseConfig(row.config), config)),
        };
      }
      const updated = await store.update(id, values);
      await ctx.audit.record({
        action: "ldap_provider_update",
        resourceType: "ldap_provider",
        resourceId: String(id),
        resourceName: updated?.name ?? row.name,
        success: true,
      });
      res.json(await present(updated ?? row));
    } catch (error) {
      fail(ctx, res, "Failed to update LDAP provider", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/ldap/providers/{id}:
   *   delete:
   *     summary: Delete an LDAP directory
   *     description: Refused while users still sign in with it. Needs ldap.manage.
   *     tags:
   *       - LDAP
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Directory deleted.
   *       403:
   *         description: Missing permission.
   *       404:
   *         description: Directory not found.
   *       409:
   *         description: Users are still linked to it.
   */
  router.delete(
    "/providers/:id",
    manage,
    async (req: Request, res: Response) => {
      try {
        const id = Number.parseInt(String(req.params.id), 10);
        const row = Number.isInteger(id) ? await store.findRow(id) : null;
        if (!row) {
          res.status(404).json({ error: "Provider not found" });
          return;
        }
        if ((await ctx.auth.countLinkedUsers(identityProvider(id))) > 0) {
          res.status(409).json({
            error:
              "Users still sign in with this directory. Disable it instead, or remove those users first.",
          });
          return;
        }
        await store.remove(id);
        await ctx.audit.record({
          action: "ldap_provider_delete",
          resourceType: "ldap_provider",
          resourceId: String(id),
          resourceName: row.name,
          success: true,
        });
        res.json({ message: "LDAP provider deleted" });
      } catch (error) {
        fail(ctx, res, "Failed to delete LDAP provider", error);
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/ldap/providers/test:
   *   post:
   *     summary: Test an LDAP directory
   *     description: Connects, signs in with the bind account and looks for users, and says which part failed. Send the id of a saved directory, new settings, or both to test changes before saving them. Needs ldap.manage.
   *     tags:
   *       - LDAP
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               id:
   *                 type: integer
   *               config:
   *                 type: object
   *     responses:
   *       200:
   *         description: "{ ok: true }, or { ok: false, stage, error } with stage connect, tls, bind or search."
   *       400:
   *         description: Missing or bad fields.
   *       403:
   *         description: Missing permission.
   *       404:
   *         description: Directory not found.
   */
  router.post(
    "/providers/test",
    manage,
    async (req: Request, res: Response) => {
      try {
        const { id, config } = req.body ?? {};
        let stored = null;
        if (id !== undefined && id !== null) {
          const row = Number.isInteger(id) ? await store.findRow(id) : null;
          if (!row) {
            res.status(404).json({ error: "Provider not found" });
            return;
          }
          stored = await store.parseConfig(row.config);
        }
        res.json(await testDirectory(await mergeConfig(stored, config ?? {})));
      } catch (error) {
        fail(ctx, res, "Failed to test LDAP provider", error);
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/ldap/links:
   *   get:
   *     summary: List your LDAP logins
   *     description: The directories the signed in user signs in with.
   *     tags:
   *       - LDAP
   *     responses:
   *       200:
   *         description: "{ providers: [{ id, label }] }"
   */
  router.get("/links", async (_req: Request, res: Response) => {
    try {
      const userId = ctx.currentActor();
      if (!userId) {
        res.status(401).json({ error: "Not signed in" });
        return;
      }
      const linked = new Set(
        (await ctx.auth.identities.list(userId)).map(
          (identity) => identity.provider,
        ),
      );
      res.json({
        providers: (await store.listRows())
          .filter((row) => linked.has(identityProvider(row.id)))
          .map((row) => ({ id: String(row.id), label: row.name })),
      });
    } catch (error) {
      fail(ctx, res, "Failed to load LDAP links", error);
    }
  });
}
