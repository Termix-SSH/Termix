import { randomUUID } from "node:crypto";
import type { Request, Response, Router } from "express";
import type { SecretSourceRepository } from "./repository.js";
import {
  PROVIDERS,
  kindsForScheme,
  providerForKind,
} from "./providers/index.js";
import {
  pickSecretSource,
  providerSourceFor,
  splitSourceHint,
  type SourceDeps,
} from "./resolver.js";
import { registerPickerRoutes } from "./picker-routes.js";
import { registerUnlockRoutes } from "./unlock-routes.js";
import { credentialGuard, referenceFailure } from "./route-helpers.js";
import { isNonEmptyString } from "../../utils/values.js";
import { clearExternalSecretCache } from "../../hosts/external-secrets.js";
import { getErrorMessage } from "../../utils/error-message.js";

function validBaseUrl(raw: unknown): string | null {
  if (!isNonEmptyString(raw)) return null;
  try {
    const url = new URL(raw.trim());
    if (!["http:", "https:"].includes(url.protocol)) return null;
    // Everyone the source is shared with sees the address.
    if (url.username || url.password) return null;
    return url.toString().replace(/(?<!\/)\/+$/, "");
  } catch {
    return null;
  }
}

export function registerSecretSourceRoutes(
  router: Router,
  deps: SourceDeps,
  repository: SecretSourceRepository,
): void {
  const { ctx, tokenStore, sessions } = deps;
  const isAdmin = () => ctx.rbac.has("admin.plugins.manage");
  const requireCredentials = credentialGuard(ctx);

  /**
   * @openapi
   * /plugin-api/secret-sources:
   *   get:
   *     summary: List secret sources visible to the caller (own + shared)
   *     tags:
   *       - Secret Sources
   *     responses:
   *       200:
   *         description: The result.
   */
  router.get(
    "/",
    requireCredentials("view") as never,
    async (_req: Request, res: Response) => {
      const userId = ctx.currentActor()!;
      try {
        const rows = await repository.listVisibleToUser(userId);
        res.json({
          sources: rows.map((row) => ({
            ...row,
            owned: row.userId === userId,
          })),
        });
      } catch (error) {
        ctx.log.error("Failed to list secret sources", error);
        res.status(500).json({ error: "Failed to list secret sources" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources:
   *   post:
   *     summary: Create a secret source
   *     description: >
   *       kind is onepassword-connect, infisical, bitwarden-sm,
   *       hashicorp-vault, bitwarden-cli, bitwarden-vault, keepass,
   *       aws-secrets-manager, azure-key-vault or gcp-secret-manager. Sharing
   *       a source with every user requires admin. The token (JSON for kinds with several fields) is
   *       stored encrypted on the server and never returned.
   *     tags:
   *       - Secret Sources
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name, baseUrl, token]
   *             properties:
   *               name:
   *                 type: string
   *               kind:
   *                 type: string
   *                 description: onepassword-connect (default) or another supported kind
   *               baseUrl:
   *                 type: string
   *               token:
   *                 type: string
   *               shared:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Done.
   */
  router.post(
    "/",
    requireCredentials("create") as never,
    async (req: Request, res: Response) => {
      const userId = ctx.currentActor()!;
      const {
        name,
        kind = "onepassword-connect",
        baseUrl,
        token,
        shared,
      } = req.body ?? {};
      const url = validBaseUrl(baseUrl);
      const provider =
        typeof kind === "string" ? providerForKind(kind) : undefined;
      if (!provider) {
        return res
          .status(400)
          .json({ error: "Unsupported secret source kind" });
      }
      if (
        !isNonEmptyString(name) ||
        !url ||
        (provider.needsCredential && !isNonEmptyString(token))
      ) {
        return res.status(400).json({
          error: "name, a valid http(s) baseUrl and token are required",
        });
      }
      if (shared === true && !(await isAdmin())) {
        return res
          .status(403)
          .json({ error: "Only admins can share a secret source" });
      }
      try {
        const id = randomUUID();
        const created = await repository.create({
          id,
          userId,
          name: name.trim(),
          kind,
          baseUrl: url,
          shared: shared === true,
        });
        if (isNonEmptyString(token)) {
          try {
            await tokenStore.set(id, token.trim());
          } catch (error) {
            await repository.deleteById(id);
            throw error;
          }
        }
        clearExternalSecretCache();
        await ctx.audit.record({
          action: "secret_source_create",
          resourceType: "secret_source",
          resourceId: created.id,
          resourceName: created.name,
          success: true,
        });
        res.json({ source: { ...created, owned: true } });
      } catch (error) {
        ctx.log.error("Failed to create secret source", error);
        res.status(500).json({ error: "Failed to create secret source" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}:
   *   put:
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     summary: Update a secret source (owner only; omit token to keep it)
   *     tags:
   *       - Secret Sources
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               baseUrl:
   *                 type: string
   *               token:
   *                 type: string
   *                 description: Leave out to keep the saved one
   *               shared:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Done.
   */
  router.put(
    "/:id",
    requireCredentials("edit") as never,
    async (req: Request, res: Response) => {
      const userId = ctx.currentActor()!;
      const { name, baseUrl, token, shared } = req.body ?? {};
      try {
        const source = await repository.findById(String(req.params.id));
        if (!source) {
          return res.status(404).json({ error: "Secret source not found" });
        }
        if (source.userId !== userId) {
          return res
            .status(403)
            .json({ error: "Only the owner can change this source" });
        }
        const url = baseUrl === undefined ? undefined : validBaseUrl(baseUrl);
        if (baseUrl !== undefined && !url) {
          return res.status(400).json({ error: "baseUrl must be http(s)" });
        }
        if (name !== undefined && !isNonEmptyString(name)) {
          return res.status(400).json({ error: "name must not be empty" });
        }
        if (shared === true && !source.shared && !(await isAdmin())) {
          return res
            .status(403)
            .json({ error: "Only admins can share a secret source" });
        }
        await repository.update(source, {
          ...(isNonEmptyString(name) ? { name: name.trim() } : {}),
          ...(url ? { baseUrl: url } : {}),
          ...(typeof shared === "boolean" ? { shared } : {}),
        });
        if (isNonEmptyString(token)) {
          await tokenStore.set(source.id, token.trim());
        }
        const provider = providerForKind(source.kind);
        if (provider?.perUser) {
          // Sessions belong to the old server.
          if (url && url !== source.baseUrl) await sessions.clearAll(source.id);
          else if (source.shared && shared === false) {
            await sessions.clearAll(source.id, userId);
          }
        }
        provider?.forget?.();
        clearExternalSecretCache();
        res.json({ success: true });
      } catch (error) {
        ctx.log.error("Failed to update secret source", error);
        res.status(500).json({ error: "Failed to update secret source" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}:
   *   delete:
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     summary: Delete a secret source (owner only)
   *     tags:
   *       - Secret Sources
   *     responses:
   *       200:
   *         description: Done.
   */
  router.delete(
    "/:id",
    requireCredentials("delete") as never,
    async (req: Request, res: Response) => {
      const userId = ctx.currentActor()!;
      try {
        const source = await repository.findById(String(req.params.id));
        if (!source) {
          return res.status(404).json({ error: "Secret source not found" });
        }
        if (source.userId !== userId) {
          return res
            .status(403)
            .json({ error: "Only the owner can change this source" });
        }
        await repository.deleteById(source.id);
        await tokenStore.clear(source.id);
        const provider = providerForKind(source.kind);
        if (provider?.perUser) await sessions.forget(source.id);
        provider?.forget?.();
        clearExternalSecretCache();
        await ctx.audit.record({
          action: "secret_source_delete",
          resourceType: "secret_source",
          resourceId: source.id,
          resourceName: source.name,
          success: true,
        });
        res.json({ success: true });
      } catch (error) {
        ctx.log.error("Failed to delete secret source", error);
        res.status(500).json({ error: "Failed to delete secret source" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources/test-reference:
   *   post:
   *     summary: Check that a secret reference resolves, without returning the secret
   *     description: Uses the same source a connection would use. Answers 200 with a status of found, invalid, no_source, not_found, denied, locked or connection.
   *     tags:
   *       - Secret Sources
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [reference]
   *             properties:
   *               reference:
   *                 type: string
   *     responses:
   *       200:
   *         description: Done.
   */
  router.post(
    "/test-reference",
    requireCredentials("view") as never,
    async (req: Request, res: Response) => {
      const userId = ctx.currentActor()!;
      const { reference, sourceId } = splitSourceHint(
        isNonEmptyString(req.body?.reference) ? req.body.reference : "",
      );
      const scheme = reference.split("://")[0].toLowerCase();
      const provider = PROVIDERS.find((entry) => entry.scheme === scheme);
      const ref = provider?.parseReference(reference) ?? null;
      if (!provider || !ref) {
        return res.json({ ok: false, status: "invalid" });
      }
      const source = await pickSecretSource(
        repository,
        userId,
        kindsForScheme(provider.scheme),
        sourceId,
      );
      const sourceProvider = source ? providerForKind(source.kind) : undefined;
      if (!source || !sourceProvider) {
        return res.json({ ok: false, status: "no_source" });
      }
      try {
        const target = await providerSourceFor(deps, source, userId);
        if (!target.credential && sourceProvider.needsCredential) {
          return res.json({ ok: false, status: "denied", source: source.name });
        }
        await sourceProvider.resolve(ctx.fetch, target, ref);
        res.json({ ok: true, status: "found", source: source.name });
      } catch (error) {
        const message = getErrorMessage(error);
        res.json({
          ok: false,
          status: referenceFailure(message),
          source: source.name,
          error: message,
        });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}/test:
   *   post:
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     summary: Check that the source is reachable and the token is accepted
   *     tags:
   *       - Secret Sources
   *     responses:
   *       200:
   *         description: Done.
   */
  router.post(
    "/:id/test",
    requireCredentials("view") as never,
    async (req: Request, res: Response) => {
      const userId = ctx.currentActor()!;
      try {
        const source = await repository.findById(String(req.params.id));
        if (!source || (source.userId !== userId && !source.shared)) {
          return res.status(404).json({ error: "Secret source not found" });
        }
        const provider = providerForKind(source.kind);
        if (!provider) {
          return res
            .status(200)
            .json({ ok: false, error: "Unsupported secret source kind" });
        }
        const target = await providerSourceFor(deps, source, userId);
        if (!target.credential && provider.needsCredential) {
          return res
            .status(200)
            .json({ ok: false, error: "No token stored for this source" });
        }
        const detail = await provider.test(ctx.fetch, target);
        res.json({ ok: true, detail });
      } catch (error) {
        res.status(200).json({ ok: false, error: getErrorMessage(error) });
      }
    },
  );

  registerPickerRoutes(router, deps, repository);
  registerUnlockRoutes(router, deps, repository);
}
