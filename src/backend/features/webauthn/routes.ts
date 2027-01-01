import type { Request, Response, Router } from "express";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { LoginMethodError } from "../../auth/types.js";
import { getActor } from "../../plugins/actor.js";
import type { FeatureContext } from "../types.js";
import type { FactorState } from "./factor.js";
import {
  normalizeUserVerification,
  parseTransports,
  requestOrigin,
  type PasskeyService,
} from "./passkeys.js";
import type { CredentialRepository } from "./repository.js";
import { passkeysOnSsoPage, passwordlessEnabled } from "./login-options.js";
import { findUser } from "./users.js";
import { removeKey } from "./keys.js";
import { getErrorMessage } from "../../utils/error-message.js";

export const PUBLIC_PATHS = ["/authenticate/options", "/login-options"];

export function registerPasskeyRoutes(
  router: Router,
  ctx: FeatureContext,
  repository: CredentialRepository,
  passkeys: PasskeyService,
  factor: FactorState,
): void {
  /**
   * While the security key step is on, turning it off and adding or removing
   * a key needs a fresh tap of one of the keys, like TOTP asks for a code.
   * Otherwise a stolen session could take the second factor away.
   */
  async function proveFactor(
    req: Request,
    res: Response,
    userId: string,
  ): Promise<boolean> {
    if (!(await factor.isOn(userId))) return true;
    return proveKey(req, res, userId);
  }
  /** A passkey signs in on its own, so adding one also asks for other factors. */
  async function mayAddKey(
    req: Request,
    res: Response,
    userId: string,
  ): Promise<boolean> {
    if (await factor.isOn(userId)) return proveKey(req, res, userId);
    try {
      await ctx.auth.assertSecondFactorProved(userId);
      return true;
    } catch (error) {
      if (!(error instanceof LoginMethodError)) throw error;
      res.status(error.status).json({ error: error.message, code: error.code });
      return false;
    }
  }

  async function proveKey(
    req: Request,
    res: Response,
    userId: string,
  ): Promise<boolean> {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!body.response) {
      res
        .status(400)
        .json({ error: "Tap a security key first", code: "proof-required" });
      return false;
    }
    if (!(await passkeys.verifyFactor(userId, body))) {
      res.status(401).json({ error: "The security key check failed" });
      return false;
    }
    return true;
  }

  /**
   * @openapi
   * /plugin-api/webauthn/credentials:
   *   get:
   *     summary: List passkeys
   *     description: Lists the caller's registered passkeys.
   *     tags:
   *       - Passkeys
   *     responses:
   *       200:
   *         description: List of passkeys.
   */
  router.get("/credentials", async (_req: Request, res: Response) => {
    const credentials = await repository.listByUserId(getActor()!);
    res.json({
      credentials: credentials.map((credential) => ({
        id: credential.id,
        name: credential.name,
        deviceType: credential.deviceType,
        backedUp: !!credential.backedUp,
        transports: parseTransports(credential.transports),
        userVerification: credential.userVerification,
        createdAt: credential.createdAt,
        lastUsedAt: credential.lastUsedAt,
      })),
    });
  });

  /**
   * @openapi
   * /plugin-api/webauthn/register/options:
   *   post:
   *     summary: Start passkey registration
   *     description: While the security key step is on it needs a security key assertion from proof-options in the body.
   *     tags:
   *       - Passkeys
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               userVerification:
   *                 type: string
   *                 enum: [required, preferred, discouraged]
   *     responses:
   *       200:
   *         description: Registration options and challenge id.
   *       400:
   *         description: The security key step is on and no assertion was sent.
   *       401:
   *         description: The security key check failed.
   *       404:
   *         description: User not found.
   */
  router.post("/register/options", async (req: Request, res: Response) => {
    const user = await findUser(ctx, getActor()!);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (!(await mayAddKey(req, res, user.id))) return;
    res.json(
      await passkeys.registrationOptions({
        userId: user.id,
        username: user.username,
        origin: requestOrigin(req.headers),
        userVerification: normalizeUserVerification(req.body?.userVerification),
      }),
    );
  });

  /**
   * @openapi
   * /plugin-api/webauthn/register/verify:
   *   post:
   *     summary: Finish passkey registration
   *     tags:
   *       - Passkeys
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [challengeId, response]
   *             properties:
   *               challengeId:
   *                 type: string
   *               response:
   *                 type: object
   *                 description: The browser's registration response
   *               name:
   *                 type: string
   *     responses:
   *       200:
   *         description: Passkey registered.
   *       400:
   *         description: Registration failed or challenge expired.
   */
  router.post("/register/verify", async (req: Request, res: Response) => {
    const userId = getActor()!;
    try {
      const result = await passkeys.register({
        userId,
        challengeId: req.body?.challengeId,
        response: req.body?.response as RegistrationResponseJSON | undefined,
        name: req.body?.name,
      });
      if (result === "expired") {
        return res
          .status(400)
          .json({ error: "Registration challenge expired" });
      }
      if (!result) {
        return res.status(400).json({ error: "Passkey registration failed" });
      }
      res.json({ success: true });
    } catch (error) {
      ctx.log.warn(
        `Passkey registration failed for ${userId}: ${getErrorMessage(error)}`,
      );
      res.status(400).json({ error: "Passkey registration failed" });
    }
  });

  /**
   * @openapi
   * /plugin-api/webauthn/login-options:
   *   get:
   *     summary: Whether the sign in page shows the Passkeys button
   *     description: Public. passwordless is false when an admin turned passkey sign in off. onSsoPage is false when the button is hidden on the single sign-on page only.
   *     tags:
   *       - Passkeys
   *     responses:
   *       200:
   *         description: The login page options.
   */
  router.get("/login-options", async (_req: Request, res: Response) => {
    res.json({
      passwordless: await passwordlessEnabled(ctx),
      onSsoPage: await passkeysOnSsoPage(ctx),
    });
  });

  /**
   * @openapi
   * /plugin-api/webauthn/authenticate/options:
   *   post:
   *     summary: Start passkey login
   *     description: Public. Authentication options, the same for everyone. The assertion is then sent to /users/auth/passkey/verify.
   *     tags:
   *       - Passkeys
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               userVerification:
   *                 type: string
   *                 enum: [required, preferred, discouraged]
   *     responses:
   *       200:
   *         description: Authentication options and challenge id.
   */
  router.post("/authenticate/options", async (req: Request, res: Response) => {
    if (!(await passwordlessEnabled(ctx))) {
      return res.status(403).json({ error: "Passkey sign in is turned off" });
    }
    const result = await passkeys.authenticationOptions({
      origin: requestOrigin(req.headers),
      userVerification: normalizeUserVerification(req.body?.userVerification),
    });
    res.json(result);
  });

  /**
   * @openapi
   * /plugin-api/webauthn/credentials/{credentialId}:
   *   delete:
   *     summary: Delete a passkey
   *     tags:
   *       - Passkeys
   *     parameters:
   *       - in: path
   *         name: credentialId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: Passkey deleted.
   */
  router.delete(
    "/credentials/:credentialId",
    async (req: Request, res: Response) => {
      const userId = getActor()!;
      if (!(await proveFactor(req, res, userId))) return;
      await removeKey(
        repository,
        factor,
        userId,
        String(req.params.credentialId),
      );
      res.json({ success: true });
    },
  );

  /**
   * @openapi
   * /plugin-api/webauthn/second-factor:
   *   get:
   *     summary: Security key step status
   *     description: Whether the caller is asked for a security key after their password, and how many keys they have.
   *     tags:
   *       - Passkeys
   *     responses:
   *       200:
   *         description: Status.
   */
  router.get("/second-factor", async (_req: Request, res: Response) => {
    const userId = getActor()!;
    const keys = await repository.listByUserId(userId);
    res.json({ enabled: await factor.isOn(userId), keys: keys.length });
  });

  /**
   * @openapi
   * /plugin-api/webauthn/second-factor/enable:
   *   post:
   *     summary: Ask for a security key after the password
   *     description: Needs a registered key and an assertion from proof-options in the body, so the key is known to work on this address. Signs the caller out everywhere else.
   *     tags:
   *       - Passkeys
   *     responses:
   *       200:
   *         description: Turned on.
   *       400:
   *         description: No key registered, or no security key assertion was sent.
   *       401:
   *         description: The security key check failed.
   *       409:
   *         description: Second factors are turned off on this server.
   */
  router.post("/second-factor/enable", async (req: Request, res: Response) => {
    const userId = getActor()!;
    const keys = await repository.listByUserId(userId);
    if (keys.length === 0) {
      return res.status(400).json({ error: "Add a security key first" });
    }
    if (!(await proveKey(req, res, userId))) return;
    try {
      await factor.turnOn(userId);
    } catch (error) {
      if (error instanceof LoginMethodError) {
        return res.status(error.status).json({ error: error.message });
      }
      throw error;
    }
    res.json({ enabled: true });
  });

  /**
   * @openapi
   * /plugin-api/webauthn/second-factor/disable:
   *   post:
   *     summary: Stop asking for a security key after the password
   *     description: Needs a security key assertion from proof-options in the body.
   *     tags:
   *       - Passkeys
   *     responses:
   *       200:
   *         description: Turned off.
   *       400:
   *         description: No security key assertion was sent.
   *       401:
   *         description: The security key check failed.
   */
  router.post("/second-factor/disable", async (req: Request, res: Response) => {
    const userId = getActor()!;
    if (!(await proveFactor(req, res, userId))) return;
    await factor.turnOff(userId);
    res.json({ enabled: false });
  });

  /**
   * @openapi
   * /plugin-api/webauthn/second-factor/proof-options:
   *   post:
   *     summary: Options for tapping a security key before turning the step on or off, or adding or removing a key
   *     tags:
   *       - Passkeys
   *     responses:
   *       200:
   *         description: Options for the browser, or null when there is no key.
   */
  router.post(
    "/second-factor/proof-options",
    async (_req: Request, res: Response) => {
      const userId = getActor()!;
      res.json({ options: await passkeys.factorOptions(userId) });
    },
  );
}
