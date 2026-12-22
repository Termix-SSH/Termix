import { once } from "node:events";
import type { Request, Response, Router } from "express";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { isRedactedSecret } from "../../plugins/sdk/settings.js";
import { createCurrentAuditLogRepository } from "../../database/repositories/factory.js";
import {
  checkSavedHead,
  lastAuditChainResult,
  runAuditChainCheck,
} from "../../utils/audit-chain.js";
import { auditEntry } from "../../utils/audit-entry.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../utils/audit-logger.js";
import { PermissionManager } from "../../utils/permission-manager.js";
import type { FeatureContext } from "../types.js";
import {
  checkSettings,
  deliver,
  sameServer,
  type CollectorSettings,
} from "./collector.js";
import {
  csvHeader,
  exportFilename,
  filtersFromQuery,
  parseHead,
  toCsvRows,
  toNdjson,
} from "./export.js";
import type { Forwarder } from "./forwarder.js";

const EXPORT_BATCH = 500;

export function registerRoutes(
  router: Router,
  ctx: FeatureContext,
  rbac: PluginContext["rbac"],
  forwarder: Forwarder,
  savedSettings: () => Promise<CollectorSettings>,
): void {
  const mayExport = rbac.require("export") as never;
  const admin = PermissionManager.getInstance().requireAdmin();

  async function record(
    req: Request,
    entry: {
      action: string;
      details: Record<string, unknown>;
      success: boolean;
      errorMessage?: string;
    },
  ): Promise<void> {
    const userId = (req as Request & { userId?: string }).userId ?? null;
    await logAudit({
      userId,
      username: userId ? await getAuditUsername(userId) : "unknown",
      action: entry.action,
      resourceType: "audit_log",
      details: JSON.stringify(entry.details),
      success: entry.success,
      errorMessage: entry.errorMessage,
      ...getRequestMeta(req),
    });
  }

  /**
   * @openapi
   * /plugin-api/audit-tools/export:
   *   get:
   *     summary: Export the audit log
   *     description: Streams the audit log as CSV or NDJSON, oldest first, with the same filters as the list. Needs audit-tools.export.
   *     tags:
   *       - Audit Tools
   *     parameters:
   *       - in: query
   *         name: format
   *         schema: { type: string, enum: [csv, ndjson], default: csv }
   *       - in: query
   *         name: userId
   *         schema: { type: string }
   *       - in: query
   *         name: action
   *         schema: { type: string }
   *       - in: query
   *         name: resourceType
   *         schema: { type: string }
   *       - in: query
   *         name: success
   *         schema: { type: string, enum: ["true", "false"] }
   *       - in: query
   *         name: startDate
   *         schema: { type: string, format: date-time }
   *       - in: query
   *         name: endDate
   *         schema: { type: string, format: date-time }
   *     responses:
   *       200:
   *         description: The audit log file.
   *       403:
   *         description: Missing permission.
   *       500:
   *         description: Failed to export the audit log.
   */
  router.get("/export", mayExport, async (req: Request, res: Response) => {
    const format = req.query.format === "ndjson" ? "ndjson" : "csv";
    const filters = filtersFromQuery(req.query as Record<string, unknown>);
    const gone = new AbortController();
    res.once("close", () => gone.abort());

    let exported = 0;
    let failed = false;
    try {
      const repository = createCurrentAuditLogRepository();
      // Entries written during the export, its own included, stay out of it.
      const end = await repository.lastId();
      let afterId = 0;
      for (;;) {
        const rows = (
          await repository.listChainBatch(afterId, EXPORT_BATCH, filters)
        ).filter((row) => row.id <= end);
        if (gone.signal.aborted) break;
        if (!res.headersSent) {
          res.setHeader(
            "Content-Type",
            format === "csv"
              ? "text/csv; charset=utf-8"
              : "application/x-ndjson",
          );
          res.setHeader(
            "Content-Disposition",
            `attachment; filename="${exportFilename(format, new Date())}"`,
          );
          res.setHeader("Cache-Control", "no-store");
          res.flushHeaders();
          if (format === "csv") res.write(csvHeader());
        }
        if (rows.length === 0) break;
        const entries = rows.map(auditEntry);
        const more = res.write(
          format === "csv" ? toCsvRows(entries) : toNdjson(entries),
        );
        exported += rows.length;
        afterId = rows[rows.length - 1].id;
        if (!more) await once(res, "drain", { signal: gone.signal });
        if (rows.length < EXPORT_BATCH) break;
      }
      if (!gone.signal.aborted) res.end();
    } catch (error) {
      if (!gone.signal.aborted) {
        failed = true;
        ctx.log.error("Failed to export the audit log", error);
        if (!res.headersSent) {
          res.status(500).json({ error: "Failed to export the audit log" });
        } else {
          // Cut the connection, so a partial file is not taken for a whole one.
          res.destroy();
        }
      }
    }

    const cancelled = !res.writableEnded && !failed;
    // Reading the whole trail is itself worth recording.
    await record(req, {
      action: "export_audit_logs",
      details: { format, exported, filters },
      success: !failed && !cancelled,
      ...(failed
        ? { errorMessage: "The export stopped early" }
        : cancelled
          ? { errorMessage: "The download was cancelled" }
          : {}),
    });
  });

  /**
   * @openapi
   * /plugin-api/audit-tools/chain:
   *   get:
   *     summary: Last audit log check
   *     description: The last hourly check of the audit log's hash chain, or null before the first one. Needs audit-tools.export.
   *     tags:
   *       - Audit Tools
   *     responses:
   *       200:
   *         description: The last check.
   *       403:
   *         description: Missing permission.
   */
  router.get("/chain", mayExport, (_req: Request, res: Response) => {
    res.json({ result: lastAuditChainResult() });
  });

  /**
   * @openapi
   * /plugin-api/audit-tools/chain/verify:
   *   post:
   *     summary: Check the audit log now
   *     description: Walks the whole hash chain and returns the result with the newest hash. Needs audit-tools.export.
   *     tags:
   *       - Audit Tools
   *     responses:
   *       200:
   *         description: The check result.
   *       403:
   *         description: Missing permission.
   *       500:
   *         description: Failed to check the audit log.
   */
  router.post(
    "/chain/verify",
    mayExport,
    async (_req: Request, res: Response) => {
      try {
        res.json({ result: await runAuditChainCheck() });
      } catch (error) {
        ctx.log.error("Failed to check the audit log", error);
        res.status(500).json({ error: "Failed to check the audit log" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/audit-tools/chain/check-head:
   *   post:
   *     summary: Compare a saved hash
   *     description: Says whether a newest hash saved earlier still matches the audit log and the chain after it holds. Needs audit-tools.export.
   *     tags:
   *       - Audit Tools
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [id, hash]
   *             properties:
   *               id: { type: integer }
   *               hash: { type: string }
   *     responses:
   *       200:
   *         description: The comparison.
   *       400:
   *         description: Not a saved hash.
   *       403:
   *         description: Missing permission.
   *       500:
   *         description: Failed to compare the saved hash.
   */
  router.post(
    "/chain/check-head",
    mayExport,
    async (req: Request, res: Response) => {
      const head = parseHead(req.body);
      if (!head) {
        res.status(400).json({ error: "A head needs an id and a hash" });
        return;
      }
      try {
        res.json({ result: await checkSavedHead(head) });
      } catch (error) {
        ctx.log.error("Failed to compare the saved head", error);
        res.status(500).json({ error: "Failed to compare the saved head" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/audit-tools/forwarding:
   *   get:
   *     summary: Audit forwarding status
   *     description: Whether audit entries are being forwarded, when the last one was sent, and what is wrong if they are not arriving. Admin only.
   *     tags:
   *       - Audit Tools
   *     responses:
   *       200:
   *         description: The status.
   *       403:
   *         description: Admin only.
   *       500:
   *         description: Failed to read the forwarding status.
   */
  router.get("/forwarding", admin, async (_req: Request, res: Response) => {
    try {
      res.json(await forwarder.status());
    } catch (error) {
      ctx.log.error("Failed to read the forwarding status", error);
      res.status(500).json({ error: "Failed to read the forwarding status" });
    }
  });

  /**
   * @openapi
   * /plugin-api/audit-tools/forwarding/test:
   *   post:
   *     summary: Send a test entry to a collector
   *     description: Sends one test entry with the given values. Leave the token out to use the saved one, which only works for the server it was saved for. Admin only.
   *     tags:
   *       - Audit Tools
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [url]
   *             properties:
   *               url: { type: string }
   *               token: { type: string }
   *               allowPrivate: { type: boolean }
   *     responses:
   *       200:
   *         description: Whether the collector took it, or why not.
   *       400:
   *         description: The address or token is not valid.
   *       403:
   *         description: Admin only.
   *       500:
   *         description: Failed to send a test entry.
   */
  router.post(
    "/forwarding/test",
    admin,
    async (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const saved = await savedSettings();
        const url = typeof body.url === "string" ? body.url.trim() : "";
        const typed =
          typeof body.token === "string" && !isRedactedSecret(body.token)
            ? body.token.trim()
            : undefined;
        const fields = checkSettings({ url, token: typed }, saved);
        if (!url) fields.url = "Enter an http or https address";
        if (Object.keys(fields).length > 0) {
          res.status(400).json({ error: "Invalid settings", fields });
          return;
        }
        const token =
          typed ?? (sameServer(url, saved.url) ? saved.token : undefined);
        const failure = await deliver(
          {
            url,
            allowPrivate: body.allowPrivate === true,
            source: "settings",
            ...(token ? { token } : {}),
          },
          {
            timestamp: new Date().toISOString(),
            username: "system",
            action: "audit_forward_test",
            resourceType: "audit_log",
            success: true,
          },
        );
        await record(req, {
          action: "test_audit_forwarding",
          details: { host: new URL(url).host, ...(failure ?? {}) },
          success: !failure,
        });
        res.json(failure ? { ok: false, error: failure } : { ok: true });
      } catch (error) {
        ctx.log.error("Failed to send a test entry", error);
        res.status(500).json({ error: "Failed to send a test entry" });
      }
    },
  );
}
