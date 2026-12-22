import type { Request, Response, Router } from "express";
import { jobs } from "../../jobs/jobs.js";
import type { JobText } from "../../jobs/types.js";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { getTlsStatus } from "../../tls/tls-service.js";
import { getAuditUsername, getRequestMeta } from "../../utils/audit-logger.js";
import type { FeatureContext } from "../types.js";
import { AcmeFailure, describeFailure } from "./failure.js";
import type { AcmeRunner } from "./runner.js";
import { renewAt } from "./schedule.js";
import { readSettings } from "./settings.js";

const failureText = (error: unknown, domain: string): JobText => ({
  key: `features.acme-ssl.failure.${error instanceof AcmeFailure ? error.code : "other"}`,
  params: { domain },
});

export function registerRoutes(
  router: Router,
  ctx: FeatureContext,
  rbac: PluginContext["rbac"],
  runner: AcmeRunner,
): void {
  const mayManage = rbac.require("manage") as never;

  /**
   * @openapi
   * /plugin-api/acme-ssl/status:
   *   get:
   *     summary: Automatic certificate status
   *     description: The certificate Termix serves, whether it renews by itself, and how the last request went. Needs acme-ssl.manage.
   *     tags:
   *       - Automatic certificate
   *     responses:
   *       200:
   *         description: The status.
   *       403:
   *         description: Missing permission.
   *       500:
   *         description: Failed to read the certificate status.
   */
  router.get("/status", mayManage, async (_req: Request, res: Response) => {
    try {
      const settings = await readSettings(ctx);
      const tls = await getTlsStatus();
      const { lastCode, lastError } = await runner.state();
      res.json({
        tls,
        failure: lastCode && {
          code: lastCode,
          detail: lastError === lastCode ? null : lastError,
          retryAt: (await runner.nextTryAt())?.toISOString() ?? null,
        },
        running: runner.running(),
        autoRenew: settings.autoRenew,
        needsNewCheck: settings.challengeType === "dns-plugin",
        renewsAt:
          tls.certificate && settings.autoRenew
            ? renewAt(tls.certificate).toISOString()
            : null,
      });
    } catch (error) {
      ctx.log.error("Failed to read the certificate status", error);
      res.status(500).json({ error: "Failed to read the certificate status" });
    }
  });

  /**
   * @openapi
   * /plugin-api/acme-ssl/request:
   *   post:
   *     summary: Get a certificate now
   *     description: Starts asking the certificate authority for a certificate with the saved settings, as a job. The certificate in use stays until the new one is installed. Needs acme-ssl.manage.
   *     tags:
   *       - Automatic certificate
   *     responses:
   *       202:
   *         description: Started, or already running.
   *       400:
   *         description: A setting is missing or has to be picked again.
   *       403:
   *         description: Missing permission.
   *       429:
   *         description: Too many requests for this domain. Carries when to try again.
   *       500:
   *         description: Failed to start the request.
   */
  router.post("/request", mayManage, async (req: Request, res: Response) => {
    try {
      const userId = (req as Request & { userId: string }).userId;
      if (runner.running()) {
        res.status(202).json({ started: false });
        return;
      }
      const { domain } = await runner.assertReady();
      const requester = {
        userId,
        username: await getAuditUsername(userId),
        ...getRequestMeta(req),
      };
      const job = jobs.start({
        ownerId: userId,
        kind: "certificate",
        featureId: ctx.id,
        title: { key: "features.acme-ssl.job", params: { domain } },
        persist: true,
      });
      runner.issue(requester).then(
        () => job.done(),
        (error) => job.fail(failureText(error, domain)),
      );
      res.status(202).json({ started: true });
    } catch (error) {
      if (error instanceof AcmeFailure) {
        res.status(error.code === "tooSoon" ? 429 : 400).json({
          error: describeFailure(error, ""),
          code: error.code,
          ...(error.code === "incomplete" ? { missing: error.detail } : {}),
          ...(error.retryAt ? { retryAt: error.retryAt.toISOString() } : {}),
        });
        return;
      }
      ctx.log.error("Failed to start the certificate request", error);
      res
        .status(500)
        .json({ error: "Failed to start the certificate request" });
    }
  });
}
