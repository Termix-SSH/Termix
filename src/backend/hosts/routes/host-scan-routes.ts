/** Find on network: scan a range for SSH, RDP and VNC, then add what is found. */

import type { Request, RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import type { ScanInfo, ScanRun } from "../../../types/host-scan.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import { createCurrentSettingsRepository } from "../../database/repositories/factory.js";
import { hit } from "../../http/rate-limit.js";
import { sshLogger } from "../../logging/logger.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { assertManualCreateAllowed, sendHostLocked } from "../locks.js";
import { findUsableCredential } from "../usable-credential.js";
import { addFoundHosts, scanRows } from "../scan/hosts.js";
import {
  assertRoom,
  currentRun,
  startRun,
  stopRun,
  type Run,
} from "../scan/runs.js";
import {
  inContainer,
  localSubnets,
  rangeAddresses,
  ScanRefused,
  scanPorts,
} from "../scan/targets.js";

const ALLOW_PUBLIC = "network_scan_public";
const SCANS = { max: 20, windowMs: 10 * 60 * 1000 };

interface HostScanRoutesDeps {
  authenticateJWT: RequestHandler;
  requireScanPermission: RequestHandler;
  /** Rows name the saved hosts they match. */
  requireViewPermission: RequestHandler;
  requireCreatePermission: RequestHandler;
  requireDataAccess: RequestHandler;
  requireAdminSettings: RequestHandler;
}

const allowsPublic = async () =>
  (await createCurrentSettingsRepository().get(ALLOW_PUBLIC)) === "true";

async function toRun(userId: string, run: Run): Promise<ScanRun> {
  const { found, abort: _abort, endedAt: _endedAt, ...rest } = run;
  return { ...rest, rows: await scanRows(userId, found.values()) };
}

async function audit(
  req: Request,
  userId: string,
  entry: {
    action: string;
    resourceName: string;
    details: Record<string, unknown>;
    error?: string;
  },
) {
  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action: entry.action,
    resourceType: "network",
    resourceName: entry.resourceName,
    details: JSON.stringify(entry.details),
    ipAddress,
    userAgent,
    success: !entry.error,
    errorMessage: entry.error,
  });
}

const STATUS: Partial<Record<ScanRefused["code"], number>> = {
  busy: 409,
  tooMany: 429,
  noAccess: 403,
  connectFailed: 422,
};

export function registerHostScanRoutes(
  router: Router,
  deps: HostScanRoutesDeps,
): void {
  const guard = [
    deps.authenticateJWT,
    deps.requireScanPermission,
    deps.requireViewPermission,
  ];
  const admin = [deps.authenticateJWT, deps.requireAdminSettings];

  const route =
    (
      what: string,
      handle: (req: Request, res: Response, userId: string) => Promise<unknown>,
    ): RequestHandler =>
    async (req, res) => {
      try {
        await handle(req, res, (req as AuthenticatedRequest).userId!);
      } catch (error) {
        if (error instanceof ScanRefused) {
          res
            .status(STATUS[error.code] ?? 400)
            .json({ error: "The scan was refused", code: error.code });
          return;
        }
        if (sendHostLocked(res, error)) return;
        sshLogger.error(`Network scan: could not ${what}`, error, {
          operation: "network_scan_route",
          error: getErrorMessage(error),
        });
        res.status(500).json({ error: `Could not ${what}` });
      }
    };

  /**
   * @openapi
   * /host/scan:
   *   get:
   *     summary: Get the network scan screen's state
   *     description: The private networks the server is on, whether it runs in a container, whether public ranges are allowed, and the caller's running or last scan with what it found. Requires network.scan and hosts.view.
   *     tags:
   *       - Network scan
   *     responses:
   *       200:
   *         description: The state.
   *       403:
   *         description: Missing network.scan.
   */
  router.get(
    "/scan",
    ...guard,
    deps.requireDataAccess,
    route("read the scan", async (_req, res, userId) => {
      const run = currentRun(userId);
      const info: ScanInfo = {
        suggestions: localSubnets(),
        inContainer: inContainer(),
        allowPublic: await allowsPublic(),
        run: run ? await toRun(userId, run) : null,
      };
      res.json(info);
    }),
  );

  /**
   * @openapi
   * /host/scan:
   *   post:
   *     summary: Scan a network for SSH, RDP and VNC
   *     description: Starts a TCP connect scan as a job. Takes IPv4 only, at most 4096 addresses and 16 ports. Loopback, link local, metadata and multicast addresses are never scanned, and public ones only when an admin allows it. With viaHostId the connects are forwarded through that SSH host, which needs connect access to it. Requires network.scan and hosts.view.
   *     tags:
   *       - Network scan
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [range]
   *             properties:
   *               range:
   *                 type: string
   *                 description: A CIDR, a range like 192.168.1.10-50 or one address.
   *               ports:
   *                 type: array
   *                 items:
   *                   type: integer
   *               viaHostId:
   *                 type: integer
   *                 nullable: true
   *     responses:
   *       202:
   *         description: The scan started.
   *       400:
   *         description: The range or ports are refused, with a code.
   *       403:
   *         description: Missing network.scan, or no access to the host.
   *       409:
   *         description: A scan is already running.
   *       422:
   *         description: Could not connect to the SSH host.
   *       429:
   *         description: Too many scans, try again later.
   */
  router.post(
    "/scan",
    ...guard,
    deps.requireDataAccess,
    route("start the scan", async (req, res, userId) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const range = typeof body.range === "string" ? body.range.trim() : "";
      if (!range || range.length > 64) throw new ScanRefused("invalidRange");
      const viaHostId = body.viaHostId ? Number(body.viaHostId) : null;
      if (viaHostId !== null) {
        const access = Number.isInteger(viaHostId)
          ? await PermissionManager.getInstance().canAccessHost(
              userId,
              viaHostId,
              "connect",
            )
          : null;
        if (!access?.hasAccess) throw new ScanRefused("noAccess");
      }
      const ports = scanPorts(body.ports);
      let addresses: string[];
      try {
        addresses = rangeAddresses(range, await allowsPublic());
      } catch (error) {
        if (error instanceof ScanRefused) {
          await audit(req, userId, {
            action: "network_scan",
            resourceName: range,
            details: { ports, viaHostId },
            error: error.code,
          });
        }
        throw error;
      }
      assertRoom(userId);
      if (hit(`network-scan:${userId}`, SCANS)) {
        throw new ScanRefused("tooMany");
      }
      await audit(req, userId, {
        action: "network_scan",
        resourceName: range,
        details: { addresses: addresses.length, ports, viaHostId },
      });
      const run = await startRun({
        userId,
        range,
        addresses,
        ports,
        viaHostId,
      });
      res.status(202).json({ run: await toRun(userId, run) });
    }),
  );

  /**
   * @openapi
   * /host/scan/stop:
   *   post:
   *     summary: Stop your running network scan
   *     description: What was found so far stays. Requires network.scan and hosts.view.
   *     tags:
   *       - Network scan
   *     responses:
   *       200:
   *         description: Whether a scan was stopped.
   */
  router.post(
    "/scan/stop",
    ...guard,
    route("stop the scan", async (_req, res, userId) => {
      res.json({ stopped: stopRun(userId) });
    }),
  );

  /**
   * @openapi
   * /host/scan/add:
   *   post:
   *     summary: Add machines a scan found as hosts
   *     description: Takes addresses from your last scan, so ports and protocols come from what was found. Machines that are a saved host already are skipped. Requires network.scan and hosts.create.
   *     tags:
   *       - Network scan
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [addresses]
   *             properties:
   *               addresses:
   *                 type: array
   *                 items:
   *                   type: string
   *               folder:
   *                 type: string
   *               tags:
   *                 type: array
   *                 items:
   *                   type: string
   *               credentialId:
   *                 type: integer
   *                 nullable: true
   *               username:
   *                 type: string
   *     responses:
   *       200:
   *         description: How many were added, skipped and failed.
   *       400:
   *         description: Nothing picked, or no such credential.
   *       404:
   *         description: The scan is gone, run it again.
   *       423:
   *         description: New hosts are managed elsewhere.
   */
  router.post(
    "/scan/add",
    ...guard,
    deps.requireCreatePermission,
    deps.requireDataAccess,
    route("add the hosts", async (req, res, userId) => {
      assertManualCreateAllowed();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const text = (value: unknown, max: number) =>
        typeof value === "string" ? value.trim().slice(0, max) : "";
      const picked = new Set(
        Array.isArray(body.addresses) ? body.addresses.map(String) : [],
      );
      if (!picked.size) {
        res.status(400).json({ error: "Pick at least one address" });
        return;
      }
      const run = currentRun(userId);
      if (!run) {
        res.status(404).json({ error: "Run the scan again" });
        return;
      }
      let credential: Awaited<ReturnType<typeof findUsableCredential>> = null;
      if (body.credentialId) {
        credential = await findUsableCredential(
          Number(body.credentialId),
          userId,
        );
        if (!credential) {
          res.status(400).json({ error: "No such credential" });
          return;
        }
      }
      const rows = await scanRows(
        userId,
        [...run.found.values()].filter((row) => picked.has(row.address)),
      );
      const tags = Array.isArray(body.tags)
        ? body.tags.map((tag) => text(tag, 100).replaceAll(",", " "))
        : [];
      res.json(
        await addFoundHosts(userId, rows, {
          folder: text(body.folder, 500),
          tags: tags.filter(Boolean).slice(0, 50),
          credentialId: credential ? Number(body.credentialId) : null,
          credentialUsername: (credential?.username as string | null) ?? null,
          username: text(body.username, 200),
        }),
      );
    }),
  );

  /**
   * @openapi
   * /host/scan/settings:
   *   get:
   *     summary: Get the network scan setting
   *     description: Whether scans may reach public ranges. Requires admin.settings.manage.
   *     tags:
   *       - Network scan
   *     responses:
   *       200:
   *         description: The setting.
   */
  router.get(
    "/scan/settings",
    ...admin,
    route("read the setting", async (_req, res) => {
      res.json({ allowPublic: await allowsPublic() });
    }),
  );

  /**
   * @openapi
   * /host/scan/settings:
   *   put:
   *     summary: Set whether scans may reach public ranges
   *     description: Loopback, link local and metadata addresses stay blocked either way. Requires admin.settings.manage.
   *     tags:
   *       - Network scan
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [allowPublic]
   *             properties:
   *               allowPublic:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: allowPublic is not true or false.
   */
  router.put(
    "/scan/settings",
    ...admin,
    route("save the setting", async (req, res, userId) => {
      const { allowPublic } = (req.body ?? {}) as { allowPublic?: unknown };
      if (typeof allowPublic !== "boolean") {
        res.status(400).json({ error: "allowPublic must be true or false" });
        return;
      }
      await createCurrentSettingsRepository().set(
        ALLOW_PUBLIC,
        String(allowPublic),
      );
      await audit(req, userId, {
        action: "update_setting",
        resourceName: ALLOW_PUBLIC,
        details: { allowPublic },
      });
      res.json({ allowPublic });
    }),
  );
}
