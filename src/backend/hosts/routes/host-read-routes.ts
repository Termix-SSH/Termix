import type { Request, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { auditSecretReveal } from "../../audit/secret-reveal.js";
import { hit } from "../../http/rate-limit.js";
import { sshLogger } from "../../logging/logger.js";
import { credentialStorageAllowed } from "../credential-storage.js";
import { isNonEmptyString } from "../../utils/values.js";
import { listHostsForUser, readHostForUser } from "../host-reads.js";
import { revealHostSecret, sharedHostConnectionAuth } from "../host-reveal.js";
import { findHostProtocol } from "../protocol-auth/registry.js";
import { listConnectionDetails } from "../connect/connection-details.js";
import { manualCreateBlockedBy } from "../locks.js";
import type { HostRouteDeps } from "./host-request.js";

// A desktop asks for this login again on every connect.
const LOCAL_AUTH_AUDIT = { max: 1, windowMs: 10 * 60 * 1000 };

export function registerHostReadRoutes(
  router: Router,
  { authenticateJWT, requireDataAccess, hostGuards }: HostRouteDeps,
) {
  /**
   * @openapi
   * /host/policy:
   *   get:
   *     summary: Host creation policy
   *     description: Whether hosts can be added by hand, or a plugin manages them all.
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: "{ manualCreate, blockedBy?, credentialStorage } where blockedBy is the managing plugin's name and credentialStorage says whether passwords and keys can be saved."
   */
  router.get("/policy", authenticateJWT, (_req: Request, res: Response) => {
    const blocked = manualCreateBlockedBy();
    const credentialStorage = credentialStorageAllowed();
    res.json(
      blocked
        ? {
            manualCreate: false,
            blockedBy: blocked.pluginName,
            credentialStorage,
          }
        : { manualCreate: true, credentialStorage },
    );
  });

  /**
   * @openapi
   * /host/db/host/{id}/connection-details:
   *   get:
   *     summary: Details of the caller's open SSH connections to a host
   *     description: Cipher, MAC, key exchange, host key, server version, compression, login method and jump path of each connection the caller has open.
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
   *         description: A list of connections, newest first. Empty when none are open.
   *       400:
   *         description: Invalid host id.
   */
  router.get(
    "/db/host/:id/connection-details",
    authenticateJWT,
    hostGuards.view,
    (req: Request, res: Response) => {
      const hostId = Number(req.params.id);
      if (!Number.isInteger(hostId) || hostId <= 0) {
        return res.status(400).json({ error: "Invalid host id" });
      }
      res.json(
        listConnectionDetails((req as AuthenticatedRequest).userId, hostId),
      );
    },
  );

  /**
   * @openapi
   * /host/db/host:
   *   get:
   *     summary: Get all SSH hosts
   *     description: Retrieves all SSH hosts for the authenticated user.
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: A list of SSH hosts.
   *       400:
   *         description: Invalid userId.
   *       500:
   *         description: Failed to fetch SSH data.
   */
  router.get(
    "/db/host",
    authenticateJWT,
    hostGuards.view,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      if (!isNonEmptyString(userId)) {
        sshLogger.warn("Invalid userId for SSH data fetch", {
          operation: "host_fetch",
          userId,
        });
        return res.status(400).json({ error: "Invalid userId" });
      }
      try {
        res.json(await listHostsForUser(userId));
      } catch (err) {
        sshLogger.error("Failed to fetch SSH hosts from database", err, {
          operation: "host_fetch",
          userId,
        });
        res.status(500).json({ error: "Failed to fetch SSH data" });
      }
    },
  );

  /**
   * @openapi
   * /host/db/host/{id}:
   *   get:
   *     summary: Get SSH host by ID
   *     description: Retrieves a specific SSH host by its ID.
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
   *         description: The requested SSH host.
   *       400:
   *         description: Invalid userId or hostId.
   *       404:
   *         description: SSH host not found.
   *       500:
   *         description: Failed to fetch SSH host.
   */
  router.get(
    "/db/host/:id",
    authenticateJWT,
    hostGuards.view,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const hostId = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const userId = (req as AuthenticatedRequest).userId;

      if (!isNonEmptyString(userId) || !hostId) {
        sshLogger.warn("Invalid userId or hostId for SSH host fetch by ID", {
          operation: "host_fetch_by_id",
          hostId: parseInt(hostId),
          userId,
        });
        return res.status(400).json({ error: "Invalid userId or hostId" });
      }
      try {
        const host = await readHostForUser(userId, hostId);
        if (!host) {
          return res.status(404).json({ error: "SSH host not found" });
        }
        res.json(host);
      } catch (err) {
        sshLogger.error("Failed to fetch SSH host by ID from database", err, {
          operation: "host_fetch_by_id",
          hostId: parseInt(hostId),
          userId,
        });
        res.status(500).json({ error: "Failed to fetch SSH host" });
      }
    },
  );

  /**
   * @openapi
   * /host/db/host/{id}/local-connection-auth:
   *   get:
   *     summary: Get the login a desktop needs to reach a shared host itself
   *     description: The minimum authentication material for connecting to a shared host from the recipient's own network. Transient; callers must not store or log it.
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
   *         description: The connection auth.
   *       400:
   *         description: Invalid id.
   *       404:
   *         description: Shared host not found.
   */
  router.get(
    "/db/host/:id/local-connection-auth",
    authenticateJWT,
    hostGuards.view,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const hostId = Number(req.params.id);
      const userId = (req as AuthenticatedRequest).userId;

      if (
        !isNonEmptyString(userId) ||
        !Number.isInteger(hostId) ||
        hostId <= 0
      ) {
        return res.status(400).json({ error: "Invalid userId or hostId" });
      }

      try {
        const result = await sharedHostConnectionAuth(userId, hostId);
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        const { auth } = result;
        const fields = (["password", "key", "keyPassword"] as const).filter(
          (field) => auth[field],
        );
        if (
          fields.length > 0 &&
          !hit(`local-auth-audit:${userId}:${hostId}`, LOCAL_AUTH_AUDIT)
        ) {
          await auditSecretReveal(req, {
            resourceType: "host",
            resourceId: hostId,
            resourceName: result.name,
            fields,
          });
        }
        res.setHeader("Cache-Control", "no-store");
        return res.json(auth);
      } catch (error) {
        sshLogger.error(
          "Failed to resolve shared host local authentication",
          error,
          {
            operation: "shared_host_local_auth_resolve",
            hostId,
            userId,
          },
        );
        return res
          .status(500)
          .json({ error: "Failed to resolve shared host authentication" });
      }
    },
  );

  /**
   * @openapi
   * /host/db/host/{id}/password:
   *   get:
   *     summary: Get host password for clipboard copy
   *     description: Returns the password for a specific host. Used by the copy-password feature.
   *     tags:
   *       - SSH
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: field
   *         schema:
   *           type: string
   *           enum: [password, sudoPassword, key, keyPassword]
   *       - in: query
   *         name: protocol
   *         schema:
   *           type: string
   *         description: A plugin protocol id; returns that protocol's saved password instead of field.
   *     responses:
   *       200:
   *         description: The requested password value.
   *       404:
   *         description: Host not found or no password set.
   */
  router.get(
    "/db/host/:id/password",
    authenticateJWT,
    hostGuards.view,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const hostId = Number(req.params.id);
      const userId = (req as AuthenticatedRequest).userId;
      const field = (req.query.field as string) || "password";
      const coreField = [
        "password",
        "sudoPassword",
        "key",
        "keyPassword",
      ].includes(field);
      // 2.8 clients ask for "<protocol>Password".
      const protocol =
        typeof req.query.protocol === "string"
          ? req.query.protocol
          : coreField
            ? undefined
            : /^([a-z][a-zA-Z0-9]*)Password$/.exec(field)?.[1];
      const protocolId = protocol ? findHostProtocol(protocol)?.id : undefined;

      if (!protocolId && (protocol || !coreField)) {
        return res.status(400).json({ error: "Invalid field" });
      }

      try {
        const result = await revealHostSecret(
          userId,
          hostId,
          field,
          protocolId,
        );
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        await auditSecretReveal(req, {
          resourceType: "host",
          resourceId: hostId,
          resourceName: result.name,
          fields: [protocolId ? "password" : field],
          protocol: protocolId,
        });
        res.json({ value: result.value });
      } catch (err) {
        sshLogger.error("Failed to fetch host password", err, {
          operation: "host_password_fetch",
          hostId,
          userId,
        });
        res.status(500).json({ error: "Failed to fetch password" });
      }
    },
  );
}
