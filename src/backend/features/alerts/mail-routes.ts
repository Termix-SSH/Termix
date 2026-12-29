import type { Request, Response, Router } from "express";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { asString } from "../../utils/values.js";
import { isEmailAddress } from "./channels/email.js";
import type { SenderDeps } from "./channels/types.js";

export function registerMailRoutes(
  router: Router,
  senders: Pick<SenderDeps, "smtp" | "sendMail">,
): void {
  /**
   * @openapi
   * /plugin-api/alerts/mail/test:
   *   post:
   *     summary: Send a test email
   *     description: Uses the saved mail server settings. Admins only.
   *     tags:
   *       - Alerts
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [to]
   *             properties:
   *               to:
   *                 type: string
   *                 description: One email address.
   *     responses:
   *       200:
   *         description: Whether the mail server took it, with the error when it did not.
   *       400:
   *         description: The address is not valid, or no mail server is set up.
   *       403:
   *         description: The caller is not an admin.
   */
  router.post(
    "/mail/test",
    PermissionManager.getInstance().requireAdmin(),
    async (req: Request, res: Response) => {
      const to = asString(req.body?.to).trim();
      if (!isEmailAddress(to))
        return res.status(400).json({ error: "Enter one email address" });
      const smtp = await senders.smtp();
      if (!smtp)
        return res.status(400).json({
          error: "Fill in and save the SMTP server and the From address first",
        });
      try {
        await senders.sendMail(smtp, {
          to: [to],
          subject: "[Termix] Test email",
          text: "This is a test email from Termix. The mail server settings work.",
        });
        res.json({ success: true });
      } catch (error) {
        res.json({ success: false, error: getErrorMessage(error) });
      }
    },
  );
}
