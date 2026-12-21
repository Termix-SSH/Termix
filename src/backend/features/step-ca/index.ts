import type { Request, Response } from "express";
import { sendResultPage } from "../opkssh/result-page.js";
import type { FeatureContext } from "../types.js";
import {
  completeStepCaSignIn,
  setStepCaCallbackServed,
} from "../vault/step-ca-callback.js";
import { stepCaCerts } from "../vault/tables.js";

/**
 * The identity provider redirects here without a Termix session: the sign-in
 * may finish in another browser, so it is matched by the OAuth state.
 */
export const PUBLIC_PATHS = ["/callback"];

export function start(ctx: FeatureContext): void {
  ctx.db.define(stepCaCerts);
  const router = ctx.http.router({ public: PUBLIC_PATHS });

  /**
   * @openapi
   * /plugin-api/step-ca/callback:
   *   get:
   *     summary: OIDC callback for a Step CA sign-in
   *     description: Public. The redirect URI registered with the identity provider behind the CA's OIDC provisioner. Exchanges the code, has the CA sign the key and tells the terminal to reconnect.
   *     tags: [SSH Certificates]
   *     parameters:
   *       - name: state
   *         in: query
   *         schema:
   *           type: string
   *       - name: code
   *         in: query
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Signed in; an HTML page the browser can close.
   *       400:
   *         description: The sign-in failed or is no longer active.
   */
  router.get("/callback", async (req: Request, res: Response) => {
    const query = (name: string): string | undefined => {
      const value = req.query[name];
      return typeof value === "string" ? value : undefined;
    };
    const result = await completeStepCaSignIn({
      state: query("state"),
      code: query("code"),
      error: query("error"),
      error_description: query("error_description"),
    });
    sendResultPage(res, result.ok ? 200 : 400, {
      ok: result.ok,
      detail: result.message,
    });
  });

  setStepCaCallbackServed(true);
  ctx.disposables.add(() => setStepCaCallbackServed(false), "step-ca callback");
}
