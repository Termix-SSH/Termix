import type { Request, Response, Router } from "express";
import type { SecretSourceRepository } from "./repository.js";
import { parseAllowlist } from "./egress.js";
import { providerForKind } from "./providers/index.js";
import type { SourceDeps } from "./resolver.js";
import type { UnlockInput } from "./bitwarden/vault-sessions.js";
import { VaultLoginError } from "./bitwarden/vault-client.js";
import { credentialGuard } from "./route-helpers.js";
import { isNonEmptyString } from "../../utils/values.js";
import { ExpiringMap } from "../../utils/expiring-map.js";
import { clearExternalSecretCache } from "../../hosts/external-secrets.js";
import { getErrorMessage } from "../../utils/error-message.js";

const UNLOCK_LIMIT = 10;
const UNLOCK_WINDOW_MS = 15 * 60_000;

/** The unlock form's body, or null when it is incomplete. */
function unlockInput(body: unknown): UnlockInput | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const password = typeof b.password === "string" ? b.password : "";
  if (!password) return null;
  if (b.method === "password" && isNonEmptyString(b.email)) {
    const code = typeof b.twoFactorCode === "string" ? b.twoFactorCode : "";
    const provider = Number(b.twoFactorProvider);
    return {
      method: "password",
      email: b.email,
      password,
      ...(code.trim() && Number.isInteger(provider)
        ? { twoFactor: { provider, code: code.trim() } }
        : {}),
    };
  }
  if (
    b.method === "apikey" &&
    isNonEmptyString(b.clientId) &&
    isNonEmptyString(b.clientSecret)
  ) {
    return {
      method: "apikey",
      clientId: b.clientId,
      clientSecret: b.clientSecret,
      password,
    };
  }
  if (b.method === "sso" && isNonEmptyString(b.redirect)) {
    return { method: "sso", redirect: b.redirect, password };
  }
  return null;
}

export function registerUnlockRoutes(
  router: Router,
  deps: SourceDeps,
  repository: SecretSourceRepository,
): void {
  const { ctx, tokenStore, sessions } = deps;
  const failures = new ExpiringMap<number[]>(UNLOCK_WINDOW_MS);
  const requireCredentials = credentialGuard(ctx);
  const allowedPrivateHosts = async () =>
    parseAllowlist(await ctx.settings.get<string>("privateEndpoints"));

  /** A source the caller can see whose users each unlock their own vault. */
  async function perUserSource(req: Request, res: Response) {
    const userId = ctx.currentActor()!;
    const source = await repository.findById(String(req.params.id));
    if (!source || (source.userId !== userId && !source.shared)) {
      res.status(404).json({ error: "Secret source not found" });
      return null;
    }
    if (!providerForKind(source.kind)?.perUser) {
      res.status(400).json({ error: "This source is not unlocked per user" });
      return null;
    }
    const credential =
      (await tokenStore.getForOwner(source.id, source.userId)) ?? "";
    return {
      userId,
      source,
      session: { id: source.id, baseUrl: source.baseUrl, credential },
    };
  }

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}/session:
   *   get:
   *     summary: Whether the caller's own vault for this source is unlocked
   *     tags:
   *       - Secret Sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: unlocked, the account email, how it was unlocked and when it locks again.
   *       400:
   *         description: This source is not unlocked per user.
   *       404:
   *         description: No such source.
   */
  router.get(
    "/:id/session",
    requireCredentials("view") as never,
    async (req: Request, res: Response) => {
      try {
        const found = await perUserSource(req, res);
        if (!found) return;
        res.json(await sessions.status(found.source.id, found.userId));
      } catch (error) {
        ctx.log.error("Failed to read vault session", error);
        res.status(500).json({ error: "Failed to read the vault session" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}/session/sso:
   *   post:
   *     summary: Start an SSO sign in to the caller's own vault
   *     description: Returns the address to open. The sign in ends on a localhost address, which the caller pastes back to the unlock route with their master password.
   *     tags:
   *       - Secret Sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The address to open.
   *       400:
   *         description: This source is not unlocked per user.
   *       404:
   *         description: No such source.
   */
  router.post(
    "/:id/session/sso",
    requireCredentials("view") as never,
    async (req: Request, res: Response) => {
      try {
        const found = await perUserSource(req, res);
        if (!found) return;
        res.json({ url: sessions.startSso(found.session, found.userId) });
      } catch (error) {
        ctx.log.error("Failed to start an SSO sign in", error);
        res.status(500).json({ error: "Failed to start the SSO sign in" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}/session:
   *   post:
   *     summary: Unlock the caller's own vault for this source
   *     description: >
   *       method is password (email, password, optional twoFactorProvider and
   *       twoFactorCode), apikey (clientId, clientSecret, password) or sso
   *       (redirect, the address the SSO window ended on, and password).
   *       password is always the master password. The vault stays unlocked for
   *       the caller only, until the source's session length runs out.
   *     tags:
   *       - Secret Sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [method, password]
   *             properties:
   *               method:
   *                 type: string
   *                 enum: [password, apikey]
   *               password:
   *                 type: string
   *               email:
   *                 type: string
   *                 description: For the password method
   *               twoFactorCode:
   *                 type: string
   *               twoFactorProvider:
   *                 type: integer
   *               clientId:
   *                 type: string
   *                 description: For the apikey method
   *               clientSecret:
   *                 type: string
   *     responses:
   *       200:
   *         description: Unlocked.
   *       400:
   *         description: Sign in failed. twoFactor lists the two-step login providers when a code is needed.
   *       404:
   *         description: No such source.
   *       429:
   *         description: Too many failed attempts.
   */
  router.post(
    "/:id/session",
    requireCredentials("view") as never,
    async (req: Request, res: Response) => {
      let found: Awaited<ReturnType<typeof perUserSource>>;
      try {
        found = await perUserSource(req, res);
      } catch (error) {
        ctx.log.error("Failed to unlock the vault", error);
        return res.status(500).json({ error: "Failed to unlock the vault" });
      }
      if (!found) return;
      const input = unlockInput(req.body);
      if (!input) {
        return res.status(400).json({ error: "Fill in every field" });
      }
      const key = `${found.source.id}:${found.userId}`;
      const now = Date.now();
      const recent = (failures.get(key) ?? []).filter(
        (at) => at > now - UNLOCK_WINDOW_MS,
      );
      if (recent.length >= UNLOCK_LIMIT) {
        return res
          .status(429)
          .json({ error: "Too many failed attempts. Try again later" });
      }
      const audit = (success: boolean) =>
        ctx.audit.record({
          action: "secret_source_unlock",
          resourceType: "secret_source",
          resourceId: found.source.id,
          resourceName: found.source.name,
          success,
        });
      try {
        const status = await sessions.unlock(
          found.session,
          found.userId,
          {
            baseUrl: found.source.baseUrl,
            allowedPrivateHosts: await allowedPrivateHosts(),
          },
          input,
        );
        failures.delete(key);
        await audit(true);
        res.json(status);
      } catch (error) {
        const message = getErrorMessage(error);
        const known =
          error instanceof VaultLoginError ||
          /master password|key derivation|asked for|too weak/i.test(message);
        const twoFactor =
          error instanceof VaultLoginError ? error.twoFactor : null;
        if (!known) ctx.log.warn(`Vault unlock failed: ${message}`);
        // Asking for a code or a server that is down is not a wrong guess.
        if (known && !twoFactor) failures.set(key, [...recent, now]);
        await audit(false);
        res.status(400).json({
          error: known ? message : "Could not reach the server",
          ...(twoFactor ? { twoFactor } : {}),
        });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}/session:
   *   delete:
   *     summary: Lock the caller's own vault for this source
   *     tags:
   *       - Secret Sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Locked.
   *       400:
   *         description: This source is not unlocked per user.
   *       404:
   *         description: No such source.
   */
  router.delete(
    "/:id/session",
    requireCredentials("view") as never,
    async (req: Request, res: Response) => {
      try {
        const found = await perUserSource(req, res);
        if (!found) return;
        await sessions.clear(found.source.id, found.userId);
        clearExternalSecretCache();
        res.json({ success: true });
      } catch (error) {
        ctx.log.error("Failed to lock the vault", error);
        res.status(500).json({ error: "Failed to lock the vault" });
      }
    },
  );
}
