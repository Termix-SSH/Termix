import type { Request, RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { getRequestMeta } from "../../audit/audit-logger.js";
import { DatabaseSaveTrigger } from "../../database/database-save-trigger.js";
import { sshLogger } from "../../logging/logger.js";
import { MAX_KNOWN_HOSTS_BYTES } from "../known-hosts-file.js";
import {
  applyKnownHostsImport,
  exportKnownHosts,
  forgetHostKeys,
  listKnownHosts,
  previewKnownHostsImport,
  type KnownHostsActor,
} from "../known-hosts.js";

const MAX_IDS = 5000;

export function readHostIds(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > MAX_IDS) return null;
  return value.every((id) => Number.isInteger(id) && id > 0) ? value : null;
}

function readContent(value: unknown): string | null {
  return typeof value === "string" &&
    value.length > 0 &&
    Buffer.byteLength(value) <= MAX_KNOWN_HOSTS_BYTES
    ? value
    : null;
}

function actorOf(req: Request): KnownHostsActor {
  return {
    userId: (req as AuthenticatedRequest).userId,
    ...getRequestMeta(req),
  };
}

function handle(
  operation: string,
  run: (req: Request, res: Response) => Promise<unknown>,
) {
  return async (req: Request, res: Response) => {
    try {
      await run(req, res);
    } catch (error) {
      sshLogger.error("Known hosts request failed", error, {
        operation,
        userId: (req as AuthenticatedRequest).userId,
      });
      res.status(500).json({ error: "Known hosts request failed" });
    }
  };
}

export function registerKnownHostsRoutes(
  router: Router,
  {
    authenticateJWT,
    requireViewPermission,
    requireEditPermission,
  }: {
    authenticateJWT: RequestHandler;
    requireViewPermission: RequestHandler;
    requireEditPermission: RequestHandler;
  },
): void {
  const badFile = (res: Response) =>
    res
      .status(400)
      .json({ error: "Expected a known_hosts file of up to 1 MB" });

  /**
   * @openapi
   * /host/known-hosts:
   *   get:
   *     summary: List saved server keys
   *     description: The server key saved on each host the caller can see.
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: "Rows of hostId, name, address, port, keyType, fingerprint (SHA256), firstSeen, changedAt, changedCount, trustedBy, canForget and exportable."
   */
  router.get(
    "/known-hosts",
    authenticateJWT,
    requireViewPermission,
    handle("known_hosts_list", async (req, res) => {
      res.json(await listKnownHosts((req as AuthenticatedRequest).userId));
    }),
  );

  /**
   * @openapi
   * /host/known-hosts/forget:
   *   post:
   *     summary: Forget saved server keys
   *     description: Removes the saved key of each host, so the next connect asks again. Needs edit access to the host.
   *     tags:
   *       - SSH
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
   *                   type: integer
   *     responses:
   *       200:
   *         description: "{ forgotten, refused } where refused lists hostId and reason."
   *       400:
   *         description: Invalid host list.
   */
  router.post(
    "/known-hosts/forget",
    authenticateJWT,
    requireEditPermission,
    DatabaseSaveTrigger.batched(
      handle("known_hosts_forget", async (req, res) => {
        const hostIds = readHostIds(req.body?.hostIds);
        if (!hostIds?.length) {
          return res.status(400).json({ error: "hostIds is required" });
        }
        res.json(await forgetHostKeys(actorOf(req), hostIds));
      }),
    ),
  );

  /**
   * @openapi
   * /host/known-hosts/import/preview:
   *   post:
   *     summary: Preview a known_hosts import
   *     description: Matches the file against saved hosts by address and port. Nothing is stored.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               content:
   *                 type: string
   *     responses:
   *       200:
   *         description: "{ rows, skipped, unmatched, truncated, revokedHosts }, each row new, same or conflict."
   *       400:
   *         description: Missing or oversized file.
   */
  router.post(
    "/known-hosts/import/preview",
    authenticateJWT,
    requireViewPermission,
    handle("known_hosts_preview", async (req, res) => {
      const content = readContent(req.body?.content);
      if (!content) return badFile(res);
      res.json(
        await previewKnownHostsImport(
          (req as AuthenticatedRequest).userId,
          content,
        ),
      );
    }),
  );

  /**
   * @openapi
   * /host/known-hosts/import/apply:
   *   post:
   *     summary: Import a known_hosts file
   *     description: Saves the new keys. A host with a different saved key is only replaced when its id is in replace.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               content:
   *                 type: string
   *               replace:
   *                 type: array
   *                 items:
   *                   type: integer
   *     responses:
   *       200:
   *         description: "{ added, replaced, kept }"
   *       400:
   *         description: Missing or oversized file.
   */
  router.post(
    "/known-hosts/import/apply",
    authenticateJWT,
    requireEditPermission,
    DatabaseSaveTrigger.batched(
      handle("known_hosts_import", async (req, res) => {
        const content = readContent(req.body?.content);
        const replace = readHostIds(req.body?.replace ?? []);
        if (!content || !replace) return badFile(res);
        res.json(await applyKnownHostsImport(actorOf(req), content, replace));
      }),
    ),
  );

  /**
   * @openapi
   * /host/known-hosts/export:
   *   get:
   *     summary: Export saved server keys
   *     description: A known_hosts file for the hosts the caller can see.
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: "{ content, missing } where missing counts keys that can't be written."
   */
  router.get(
    "/known-hosts/export",
    authenticateJWT,
    requireViewPermission,
    handle("known_hosts_export", async (req, res) => {
      res.json(await exportKnownHosts((req as AuthenticatedRequest).userId));
    }),
  );
}
