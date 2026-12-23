import express, {
  type Express,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import crypto from "node:crypto";
import type { AuthenticatedRequest } from "../../types/index.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../audit/audit-logger.js";
import { passesFreshCheck } from "../auth/fresh-check.js";
import { databaseLogger } from "../logging/logger.js";
import { ExpiringMap } from "../utils/expiring-map.js";
import {
  backupFile,
  dataDir,
  deleteBackup,
  isBackingUp,
  listBackups,
  measureData,
  startBackup,
} from "./backups.js";
import { freeBytes } from "./files.js";
import {
  addPart,
  mayRestore,
  PART_BYTES,
  restoreStatus,
  startRestore,
  startUpload,
} from "./first-run.js";
import { keysOutside } from "./keys.js";
import { assertPassphrase, MAX_PASSPHRASE } from "./make-backup.js";
import { BackupProblem } from "./problem.js";

/** A link the browser downloads from by itself. Good once, for a minute. */
const tickets = new ExpiringMap<string>(60_000, 100);

const STATUS: Partial<Record<BackupProblem["code"], number>> = {
  busy: 409,
  notEmpty: 409,
  noSpace: 507,
};

function fail(res: Response, error: unknown, operation: string): void {
  if (error instanceof BackupProblem) {
    res
      .status(STATUS[error.code] ?? 400)
      .json({ error: error.message, code: error.code });
    return;
  }
  databaseLogger.error("Server backup request failed", error, { operation });
  if (!res.headersSent) res.status(500).json({ error: "That did not work" });
}

async function audit(req: Request, action: string, name: string) {
  const { userId } = req as AuthenticatedRequest;
  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId: userId!,
    username: await getAuditUsername(userId!),
    action,
    resourceType: "server_backup",
    resourceName: name,
    ipAddress,
    userAgent,
    success: true,
  });
}

export function registerServerBackupRoutes(
  app: Express,
  requireAdmin: RequestHandler,
): void {
  /**
   * @openapi
   * /server-backup:
   *   get:
   *     summary: List the full backups of this server
   *     description: >
   *       The backups in the data folder, how big a new one gets before it is
   *       packed, and which keys come from outside the data folder. Admin only.
   *     tags:
   *       - Server backup
   *     responses:
   *       200:
   *         description: "{ backups, size, outsideKeys, freeBytes, running }"
   *       403:
   *         description: Admin access required.
   */
  app.get("/server-backup", requireAdmin, async (_req, res) => {
    try {
      const [backups, size, outsideKeys] = await Promise.all([
        listBackups(),
        measureData(),
        keysOutside(),
      ]);
      res.json({
        backups,
        size,
        outsideKeys,
        freeBytes: freeBytes(dataDir()),
        running: isBackingUp(),
      });
    } catch (error) {
      fail(res, error, "server_backup_list");
    }
  });

  /**
   * @openapi
   * /server-backup:
   *   post:
   *     summary: Make a full backup of this server
   *     description: >
   *       Starts a job that writes one encrypted file with the database, keys,
   *       settings, plugins and certificates to the data folder. Whoever has
   *       the passphrase can open every saved password in it. Needs an admin
   *       signed in with a session who proves a second factor first (see
   *       /users/auth/step-up), or sends the account password.
   *     tags:
   *       - Server backup
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [passphrase]
   *             properties:
   *               passphrase:
   *                 type: string
   *                 minLength: 12
   *               currentPassword:
   *                 type: string
   *                 description: The account password, for an account without a second factor.
   *               recordings:
   *                 type: boolean
   *                 description: Put session recordings in too.
   *               outsideKeys:
   *                 type: boolean
   *                 description: Put in the keys that come from the environment or a key file.
   *     responses:
   *       202:
   *         description: "The job started: { name, jobId }"
   *       400:
   *         description: The passphrase is too short.
   *       403:
   *         description: Not an admin, or the fresh check is missing. See code.
   *       409:
   *         description: A backup is already being made.
   *       507:
   *         description: Not enough free space.
   */
  app.post("/server-backup", requireAdmin, async (req, res) => {
    try {
      const { passphrase, recordings, outsideKeys } = req.body as Record<
        string,
        unknown
      >;
      try {
        assertPassphrase(passphrase);
      } catch (error) {
        res.status(400).json({
          error: (error as Error).message,
          code: "PASSPHRASE_LENGTH",
        });
        return;
      }
      if (!(await passesFreshCheck(req, res))) return;
      const { ipAddress, userAgent } = getRequestMeta(req);
      const { name, jobId } = await startBackup({
        ownerId: (req as AuthenticatedRequest).userId!,
        passphrase,
        recordings: recordings === true,
        outsideKeys: outsideKeys === true,
        ipAddress,
        userAgent,
      });
      res.status(202).json({ name, jobId });
    } catch (error) {
      fail(res, error, "server_backup_start");
    }
  });

  /**
   * @openapi
   * /server-backup/{name}/download:
   *   post:
   *     summary: Get a one use link for a backup
   *     description: >
   *       The answer is a ticket for GET /server-backup/download, good once
   *       within a minute, so a browser can save the file straight to disk.
   *       Admin only.
   *     tags:
   *       - Server backup
   *     parameters:
   *       - in: path
   *         name: name
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: "{ ticket }"
   *       404:
   *         description: No such backup.
   */
  app.post("/server-backup/:name/download", requireAdmin, async (req, res) => {
    try {
      const name = String(req.params.name);
      if (!(await backupFile(name))) {
        res.status(404).json({ error: "Backup not found" });
        return;
      }
      const ticket = crypto.randomBytes(32).toString("base64url");
      tickets.set(ticket, name);
      await audit(req, "download_server_backup", name);
      res.json({ ticket });
    } catch (error) {
      fail(res, error, "server_backup_ticket");
    }
  });

  /**
   * @openapi
   * /server-backup/download:
   *   get:
   *     summary: Download a backup with a one use ticket
   *     tags:
   *       - Server backup
   *     security: []
   *     parameters:
   *       - in: query
   *         name: ticket
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The encrypted backup file.
   *       404:
   *         description: The ticket is unknown, used or too old.
   */
  app.get("/server-backup/download", async (req, res) => {
    try {
      const { ticket } = req.query;
      const name = typeof ticket === "string" ? tickets.take(ticket) : null;
      const found = name ? await backupFile(name) : null;
      if (!found) {
        res.status(404).json({ error: "This link no longer works" });
        return;
      }
      res.setHeader("Content-Type", "application/octet-stream");
      res.download(found.file, name!, { dotfiles: "allow" }, (error) => {
        // The browser went away, or the file did.
        if (error && !res.headersSent) fail(res, error, "server_backup_get");
      });
    } catch (error) {
      fail(res, error, "server_backup_get");
    }
  });

  /**
   * @openapi
   * /server-backup/{name}:
   *   delete:
   *     summary: Delete a backup from the data folder
   *     tags:
   *       - Server backup
   *     parameters:
   *       - in: path
   *         name: name
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       204:
   *         description: Deleted.
   *       404:
   *         description: No such backup.
   */
  app.delete("/server-backup/:name", requireAdmin, async (req, res) => {
    try {
      const name = String(req.params.name);
      if (!(await deleteBackup(name))) {
        res.status(404).json({ error: "Backup not found" });
        return;
      }
      await audit(req, "delete_server_backup", name);
      res.status(204).end();
    } catch (error) {
      fail(res, error, "server_backup_delete");
    }
  });

  registerFirstRunRoutes(app);
}

const onlyOnNewServer: RequestHandler = async (req, res, next) => {
  try {
    if (await mayRestore(req)) return next();
    res.status(403).json({
      error: "This server already has accounts",
      code: "notEmpty",
    });
  } catch (error) {
    fail(res, error, "server_restore_check");
  }
};

function registerFirstRunRoutes(app: Express): void {
  /**
   * @openapi
   * /server-backup/restore:
   *   get:
   *     summary: How a restore on a new server goes
   *     description: >
   *       Says whether this server still takes a backup, which is only while it
   *       has no accounts, and how far a running restore is.
   *     tags:
   *       - Server backup
   *     security: []
   *     responses:
   *       200:
   *         description: "{ available, step, percent, code, undone }"
   */
  app.get("/server-backup/restore", async (req, res) => {
    try {
      res.json(
        (await mayRestore(req))
          ? { available: true, ...restoreStatus() }
          : { available: false },
      );
    } catch (error) {
      fail(res, error, "server_restore_status");
    }
  });

  /**
   * @openapi
   * /server-backup/restore/upload:
   *   post:
   *     summary: Start sending a backup to a new server
   *     description: Only while the server has no accounts.
   *     tags:
   *       - Server backup
   *     security: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [size]
   *             properties:
   *               size:
   *                 type: integer
   *     responses:
   *       200:
   *         description: "{ id, partBytes }, the most bytes one part may have"
   *       403:
   *         description: The server already has accounts.
   *       507:
   *         description: Not enough free space.
   */
  app.post(
    "/server-backup/restore/upload",
    onlyOnNewServer,
    async (req, res) => {
      try {
        const { size } = req.body as { size?: unknown };
        if (!Number.isSafeInteger(size) || (size as number) <= 0) {
          res.status(400).json({ error: "The size is missing" });
          return;
        }
        const id = await startUpload(size as number);
        res.json({ id, partBytes: PART_BYTES });
      } catch (error) {
        fail(res, error, "server_restore_upload");
      }
    },
  );

  /**
   * @openapi
   * /server-backup/restore/upload/{id}:
   *   put:
   *     summary: Send the next part of a backup
   *     description: >
   *       Answers how many bytes the server has. When that is not the end of
   *       this part, go on from there.
   *     tags:
   *       - Server backup
   *     security: []
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: offset
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/octet-stream:
   *           schema:
   *             type: string
   *             format: binary
   *     responses:
   *       200:
   *         description: "{ received }"
   *       403:
   *         description: The server already has accounts.
   *       404:
   *         description: No such upload.
   *       413:
   *         description: The part is too big.
   */
  app.put(
    "/server-backup/restore/upload/:id",
    onlyOnNewServer,
    express.raw({ type: "application/octet-stream", limit: PART_BYTES }),
    async (req, res) => {
      try {
        const offset = Number(req.query.offset);
        if (!Buffer.isBuffer(req.body) || !Number.isSafeInteger(offset)) {
          res.status(400).json({ error: "Send the part as bytes" });
          return;
        }
        const received = await addPart(String(req.params.id), offset, req.body);
        if (received === null) {
          res.status(404).json({ error: "Upload not found" });
          return;
        }
        res.json({ received });
      } catch (error) {
        fail(res, error, "server_restore_upload");
      }
    },
  );

  /**
   * @openapi
   * /server-backup/restore:
   *   post:
   *     summary: Restore the uploaded backup
   *     description: >
   *       Checks the whole file first. Nothing changes when it is refused. When
   *       it is good the server restarts with it. Only while the server has no
   *       accounts. Ask GET /server-backup/restore how it goes.
   *     tags:
   *       - Server backup
   *     security: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [id, passphrase]
   *             properties:
   *               id:
   *                 type: string
   *               passphrase:
   *                 type: string
   *               encryptionKey:
   *                 type: string
   *                 description: For a backup made without its ENCRYPTION_KEY.
   *     responses:
   *       202:
   *         description: The restore runs.
   *       400:
   *         description: The upload is not complete or the passphrase is missing.
   *       403:
   *         description: The server already has accounts.
   *       409:
   *         description: A restore already runs.
   */
  app.post("/server-backup/restore", onlyOnNewServer, (req, res) => {
    try {
      const { id, passphrase, encryptionKey } = req.body as Record<
        string,
        unknown
      >;
      if (
        typeof id !== "string" ||
        typeof passphrase !== "string" ||
        !passphrase ||
        passphrase.length > MAX_PASSPHRASE ||
        !(encryptionKey === undefined || typeof encryptionKey === "string")
      ) {
        res.status(400).json({
          error: "The passphrase is missing",
          code: "wrongPassphrase",
        });
        return;
      }
      void startRestore({
        id,
        passphrase,
        encryptionKey: (encryptionKey as string) || undefined,
        ipAddress: getRequestMeta(req).ipAddress,
      });
      res.status(202).json({ started: true });
    } catch (error) {
      fail(res, error, "server_restore_start");
    }
  });
}
