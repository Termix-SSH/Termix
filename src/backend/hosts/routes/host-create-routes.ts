import type { Request, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { sshLogger, databaseLogger } from "../../logging/logger.js";
import { pluginEvents, TOPICS } from "../../plugins/events.js";
import { getRequestMeta } from "../../audit/audit-logger.js";
import {
  CredentialStorageError,
  sendCredentialStorageOff,
} from "../credential-storage.js";
import { isQuickConnectAuthType } from "../connect/auth-provider-registry.js";
import { ensureCoreSshAuthProviders } from "../connect/core-providers.js";
import {
  isOptionalAuthType,
  isOptionalBoolean,
  isValidPort,
  stripSensitiveFields,
} from "../host-normalizers.js";
import { isNonEmptyString } from "../../utils/values.js";
import { validateParentHostId } from "../host-parent-validation.js";
import { newHostColumns } from "../host-columns.js";
import { storeNewHost } from "../host-create.js";
import {
  applyTemplateToBody,
  findTemplate,
  writeTemplatePluginSettings,
} from "../templates/use.js";
import type { HostTemplate } from "../../../types/host-templates.js";
import { quickConnectHost } from "../quick-connect.js";
import { requireManualCreate } from "../locks.js";
import {
  readProtocolAuthPayload,
  withProtocolAuth,
} from "../protocol-auth/protocol-auth.js";
import {
  applyHostEnrollmentDefaults,
  requireHostEnrollmentAccessForPath,
} from "./host-enrollment-auth.js";
import {
  hostWriteHasSecret,
  notifyStatsHostUpdated,
  readHostBody,
  upload,
  type HostRouteDeps,
} from "./host-request.js";

export function registerHostCreateRoutes(
  router: Router,
  { authenticateJWT, requireDataAccess, hostGuards }: HostRouteDeps,
) {
  /**
   * @openapi
   * /host/db/host:
   *   post:
   *     summary: Create SSH host
   *     description: Creates a new SSH host configuration. With templateId, what the body leaves out comes from that host template.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [ip]
   *             properties:
   *               ip:
   *                 type: string
   *               port:
   *                 type: integer
   *                 description: Required without a template.
   *               name:
   *                 type: string
   *               careful:
   *                 type: boolean
   *                 description: Marks a host to be careful with. The apps show it and ask before risky actions. It is not a permission.
   *               templateId:
   *                 type: integer
   *                 description: One of the caller's own host templates.
   *     responses:
   *       200:
   *         description: Host created successfully. templateMissing names what the template linked to that is gone (credential, jumpHosts, parentHost).
   *       400:
   *         description: Invalid SSH data.
   *       404:
   *         description: The caller has no template with that id.
   *       500:
   *         description: Failed to save SSH data.
   */
  router.post(
    ["/db/host", "/enroll"],
    authenticateJWT,
    hostGuards.create,
    requireDataAccess,
    requireManualCreate,
    requireHostEnrollmentAccessForPath,
    upload.single("key"),
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const body = readHostBody(req, { operation: "host_create", userId });
      if ("error" in body) {
        return res.status(400).json({ error: body.error });
      }
      let { hostData } = body;

      let template: HostTemplate | null = null;
      if (hostData.templateId !== undefined && hostData.templateId !== null) {
        template = await findTemplate(userId, hostData.templateId);
        if (!template) {
          return res.status(404).json({ error: "Template not found" });
        }
        hostData = applyTemplateToBody(template.setup, hostData);
      }
      if (req.path === "/enroll") {
        hostData = applyHostEnrollmentDefaults(hostData);
      }
      if (hostWriteHasSecret(hostData)) return sendCredentialStorageOff(res);

      const {
        name,
        parentHostId,
        ip,
        port,
        authMethod,
        authType,
        shareSshAuth,
        enableSsh,
      } = hostData;
      const protocolAuthPatch = readProtocolAuthPayload(hostData);
      databaseLogger.info("Creating SSH host", {
        operation: "host_create",
        userId,
        name,
        ip,
      });

      if (
        !isNonEmptyString(userId) ||
        !isNonEmptyString(ip) ||
        !isValidPort(port) ||
        !isOptionalBoolean(shareSshAuth) ||
        !isOptionalBoolean(enableSsh) ||
        !isOptionalAuthType(authType) ||
        !isOptionalAuthType(authMethod)
      ) {
        sshLogger.warn("Invalid SSH data input validation failed", {
          operation: "host_create",
          userId,
          hasIp: !!ip,
          port,
          isValidPort: isValidPort(port),
        });
        return res.status(400).json({ error: "Invalid SSH data" });
      }

      let validatedParentHostId: number | null = null;
      if (parentHostId !== undefined && parentHostId !== null) {
        const numericParentHostId = Number(parentHostId);
        if (!Number.isInteger(numericParentHostId)) {
          return res.status(400).json({ error: "Invalid parent host" });
        }
        const parentError = await validateParentHostId(
          userId,
          [],
          numericParentHostId,
        );
        if (parentError) {
          return res.status(400).json({ error: parentError });
        }
        validatedParentHostId = numericParentHostId;
      }

      const built = newHostColumns(
        userId,
        hostData,
        validatedParentHostId,
        protocolAuthPatch,
      );
      if ("error" in built) {
        return res.status(400).json({ error: built.error });
      }

      try {
        const stored = await storeNewHost({
          userId,
          hostData,
          columns: built.columns,
          protocolAuthPatch,
          requestMeta: getRequestMeta(req),
        });
        if ("error" in stored) {
          return res.status(stored.status).json({ error: stored.error });
        }

        if (template) {
          await writeTemplatePluginSettings(
            userId,
            stored.hostId,
            template.setup,
          );
        }

        res.json({
          ...(await withProtocolAuth(stripSensitiveFields(stored.host))),
          ...(template?.missing.length
            ? { templateMissing: template.missing }
            : {}),
        });
        pluginEvents.emit(TOPICS.hostCreated, {
          hostId: stored.hostId,
          userId,
        });
        notifyStatsHostUpdated(stored.hostId, userId, "host_create");
      } catch (err) {
        if (err instanceof CredentialStorageError) {
          return sendCredentialStorageOff(res);
        }
        sshLogger.error("Failed to save SSH host to database", err, {
          operation: "host_create",
          userId,
          name,
          ip,
          port,
          authType: built.authType,
        });
        res.status(500).json({ error: "Failed to save SSH data" });
      }
    },
  );

  /**
   * @openapi
   * /host/enroll:
   *   post:
   *     summary: Enroll a host with an API key
   *     description: Creates a host owned by the user assigned to the API key. The user's encrypted data must be unlocked by an active sign-in.
   *     tags:
   *       - Host Enrollment
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [ip]
   *             properties:
   *               name:
   *                 type: string
   *               templateId:
   *                 type: integer
   *                 description: One of the user's host templates to start from.
   *               ip:
   *                 type: string
   *               port:
   *                 type: integer
   *                 minimum: 1
   *                 maximum: 65535
   *                 default: 22
   *               username:
   *                 type: string
   *               authType:
   *                 type: string
   *                 enum: [none, password, key, credential, agent]
   *                 default: none
   *               password:
   *                 type: string
   *               folder:
   *                 type: string
   *               tags:
   *                 oneOf:
   *                   - type: string
   *                   - type: array
   *                     items:
   *                       type: string
   *     responses:
   *       200:
   *         description: Host enrolled successfully.
   *       400:
   *         description: Invalid host data.
   *       401:
   *         description: Missing or invalid API key.
   *       423:
   *         description: The API key user's encrypted data is locked.
   *       500:
   *         description: Failed to enroll the host.
   */
  /**
   * @openapi
   * /host/quick-connect:
   *   post:
   *     summary: Create a temporary SSH connection without saving to database
   *     description: Returns a temporary host configuration for immediate use
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - ip
   *               - port
   *               - username
   *               - authType
   *             properties:
   *               ip:
   *                 type: string
   *                 description: SSH server IP or hostname
   *               port:
   *                 type: number
   *                 description: SSH server port
   *               username:
   *                 type: string
   *                 description: SSH username
   *               authType:
   *                 type: string
   *                 description: Any registered SSH auth type that works for an unsaved host (password, key, credential, agent, none, or one a plugin marks for Quick Connect).
   *               password:
   *                 type: string
   *                 description: Password (required if authType is password)
   *               key:
   *                 type: string
   *                 description: SSH private key (required if authType is key)
   *               keyPassword:
   *                 type: string
   *                 description: SSH key password (optional)
   *               keyType:
   *                 type: string
   *                 description: SSH key type
   *               credentialId:
   *                 type: number
   *                 description: Credential ID (required if authType is credential)
   *               overrideCredentialUsername:
   *                 type: boolean
   *                 description: Use provided username instead of credential username
   *     responses:
   *       200:
   *         description: Temporary host configuration created successfully
   *       400:
   *         description: Invalid request data
   *       401:
   *         description: Unauthorized
   *       403:
   *         description: Forbidden
   *       404:
   *         description: Credential not found
   *       500:
   *         description: Server error
   */
  router.post(
    "/quick-connect",
    authenticateJWT,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const { ip, port, username, authType } = req.body;

      if (
        !isNonEmptyString(ip) ||
        !isValidPort(port) ||
        !isNonEmptyString(username) ||
        !authType
      ) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      ensureCoreSshAuthProviders();
      if (!isQuickConnectAuthType(String(authType))) {
        return res
          .status(400)
          .json({ error: "That auth type cannot be used for Quick Connect" });
      }

      try {
        const result = await quickConnectHost(userId, req.body);
        if ("error" in result) {
          return res.status(result.status).json({ error: result.error });
        }
        return res.status(200).json(result.host);
      } catch (error) {
        sshLogger.error("Quick connect failed", error, {
          operation: "quick_connect",
          userId,
          ip,
          port,
          authType,
        });
        return res
          .status(500)
          .json({ error: "Failed to create quick connection" });
      }
    },
  );
}
