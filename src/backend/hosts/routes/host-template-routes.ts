import type { Request, Response, Router } from "express";
import { createCurrentHostTemplateRepository } from "../../database/repositories/factory.js";
import { databaseLogger } from "../../logging/logger.js";
import {
  MAX_HOST_TEMPLATES,
  templateName,
} from "../../../types/host-templates.js";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { asObject } from "../../utils/values.js";
import { buildTemplateSetup } from "../templates/build.js";
import { encodeSetup } from "../templates/setup.js";
import { readTemplates } from "../templates/use.js";
import type { HostRouteDeps } from "./host-request.js";

const userOf = (req: Request) => (req as AuthenticatedRequest).userId;

function idOf(value: unknown): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function failed(res: Response, message: string, error: unknown) {
  databaseLogger.error(message, error);
  res.status(500).json({ error: message });
}

export function registerHostTemplateRoutes(
  router: Router,
  { authenticateJWT, requireDataAccess, hostGuards }: HostRouteDeps,
): void {
  /**
   * @openapi
   * /host/templates:
   *   get:
   *     summary: List the caller's host templates
   *     description: A template is the setup of one host without its name, address, passwords and keys. A link to a credential, jump host or parent host that is gone is left out of the setup and named in missing.
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: The templates.
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 type: object
   *                 properties:
   *                   id:
   *                     type: integer
   *                   syncId:
   *                     type: string
   *                   name:
   *                     type: string
   *                   setup:
   *                     type: object
   *                     description: Fields of a host body. One that follows a host default is not in it.
   *                   missing:
   *                     type: array
   *                     items:
   *                       type: string
   *                       enum: [credential, jumpHosts, parentHost]
   *       500:
   *         description: Failed to read the templates.
   */
  router.get(
    "/templates",
    authenticateJWT,
    hostGuards.view,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      try {
        const rows =
          await createCurrentHostTemplateRepository().listByUserId(userId);
        res.json(await readTemplates(userId, rows));
      } catch (error) {
        failed(res, "Failed to read host templates", error);
      }
    },
  );

  /**
   * @openapi
   * /host/templates:
   *   post:
   *     summary: Save a host's setup as a template
   *     description: The server reads the host itself. Passwords, keys and other secrets are never stored in a template. Send its id as templateId when creating a host to start from it.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name, hostId]
   *             properties:
   *               name:
   *                 type: string
   *                 maxLength: 64
   *               hostId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: The saved template.
   *       400:
   *         description: Invalid name or host, or the host's setup is too large.
   *       404:
   *         description: The caller owns no host with that id.
   *       409:
   *         description: The caller already has the most templates allowed.
   *       500:
   *         description: Failed to save the template.
   */
  router.post(
    "/templates",
    authenticateJWT,
    hostGuards.create,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      const body = asObject(req.body);
      const name = templateName(body.name);
      const hostId = idOf(body.hostId);
      if (!name || !hostId) {
        return res.status(400).json({ error: "Invalid name or host" });
      }
      try {
        const repository = createCurrentHostTemplateRepository();
        const existing = await repository.listByUserId(userId);
        if (existing.length >= MAX_HOST_TEMPLATES) {
          return res.status(409).json({ error: "Too many host templates" });
        }
        const built = await buildTemplateSetup(userId, hostId);
        if (!built) return res.status(404).json({ error: "Host not found" });
        const setup = encodeSetup(built);
        if (!setup) {
          return res
            .status(400)
            .json({ error: "This host's setup is too large for a template" });
        }
        const row = await repository.create(userId, { name, setup });
        res.json((await readTemplates(userId, [row]))[0]);
      } catch (error) {
        failed(res, "Failed to save the host template", error);
      }
    },
  );

  /**
   * @openapi
   * /host/templates/{id}:
   *   put:
   *     summary: Rename a host template
   *     tags:
   *       - SSH
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name]
   *             properties:
   *               name:
   *                 type: string
   *                 maxLength: 64
   *     responses:
   *       200:
   *         description: Renamed.
   *       400:
   *         description: Invalid name.
   *       404:
   *         description: The caller has no template with that id.
   *       500:
   *         description: Failed to rename the template.
   */
  router.put(
    "/templates/:id",
    authenticateJWT,
    hostGuards.create,
    async (req: Request, res: Response) => {
      const id = idOf(req.params.id);
      const name = templateName(asObject(req.body).name);
      if (!name) return res.status(400).json({ error: "Invalid name" });
      try {
        const row =
          id &&
          (await createCurrentHostTemplateRepository().rename(
            userOf(req),
            id,
            name,
          ));
        if (!row) return res.status(404).json({ error: "Template not found" });
        res.json({ id: row.id, name: row.name });
      } catch (error) {
        failed(res, "Failed to rename the host template", error);
      }
    },
  );

  /**
   * @openapi
   * /host/templates/{id}:
   *   delete:
   *     summary: Delete a host template
   *     description: Hosts made from it are not touched.
   *     tags:
   *       - SSH
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Deleted.
   *       404:
   *         description: The caller has no template with that id.
   *       500:
   *         description: Failed to delete the template.
   */
  router.delete(
    "/templates/:id",
    authenticateJWT,
    hostGuards.create,
    async (req: Request, res: Response) => {
      const id = idOf(req.params.id);
      try {
        const deleted =
          id &&
          (await createCurrentHostTemplateRepository().delete(userOf(req), id));
        if (!deleted) {
          return res.status(404).json({ error: "Template not found" });
        }
        res.json({ success: true });
      } catch (error) {
        failed(res, "Failed to delete the host template", error);
      }
    },
  );
}
