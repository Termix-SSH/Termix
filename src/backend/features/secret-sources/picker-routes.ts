import type { Request, Response, Router } from "express";
import type { SecretSourceRepository } from "./repository.js";
import { kindsForScheme, providerForKind } from "./providers/index.js";
import { PickPathError, type PickItem } from "./providers/types.js";
import {
  providerSourceFor,
  usableSources,
  withSourceHint,
  type SourceDeps,
} from "./resolver.js";
import { UnlockRequiredError } from "./bitwarden/vault-sessions.js";
import { credentialGuard, referenceFailure } from "./route-helpers.js";
import { getErrorMessage } from "../../utils/error-message.js";

const PICK_LIMIT = 100;

/** Folders first, then by name. */
function byTypeThenName(a: PickItem, b: PickItem): number {
  if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
  return a.name.localeCompare(b.name);
}

export function registerPickerRoutes(
  router: Router,
  deps: SourceDeps,
  repository: SecretSourceRepository,
): void {
  const { ctx } = deps;
  const requireCredentials = credentialGuard(ctx);

  /** The provider and target for a listing, or null once an answer is sent. */
  async function openForPicking(req: Request, res: Response) {
    const userId = ctx.currentActor()!;
    const source = await repository.findById(String(req.params.id));
    if (!source || (source.userId !== userId && !source.shared)) {
      res.status(404).json({ error: "Secret source not found" });
      return null;
    }
    const provider = providerForKind(source.kind);
    if (!provider) {
      res.status(400).json({ error: "Unsupported secret source kind" });
      return null;
    }
    // Only a reference that would otherwise use another source names its own.
    const sources = await usableSources(
      repository,
      userId,
      kindsForScheme(provider.scheme),
    );
    const refer = (reference: string) =>
      sources[0]?.id === source.id
        ? reference
        : withSourceHint(reference, source.id);
    return {
      provider,
      target: await providerSourceFor(deps, source, userId),
      refer,
    };
  }

  function pickFailed(res: Response, error: unknown): void {
    if (error instanceof UnlockRequiredError) {
      res.status(409).json({ error: "Unlock your vault first", locked: true });
    } else if (error instanceof PickPathError) {
      res.status(400).json({ error: "Invalid path" });
    } else {
      const message = getErrorMessage(error);
      ctx.log.warn(`Listing secret source items failed: ${message}`);
      // A token that may read a secret often may not list its folder.
      const denied = referenceFailure(message) === "denied";
      res.status(502).json({
        error: "Could not list the items",
        ...(denied ? { denied: true } : {}),
      });
    }
  }

  const queryText = (value: unknown, max: number) =>
    typeof value === "string" ? value.slice(0, max) : "";

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}/items:
   *   get:
   *     summary: What there is to pick in a secret source
   *     description: >
   *       Lists one place of a source you own or that is shared with you, as
   *       names, ids and references. Never returns a secret value. A row of
   *       type folder opens by sending its path back. A row of type item
   *       either has a reference, or has fields to list with the fields
   *       route. A reference ends in ?source= when another source would be
   *       used without it.
   *     tags:
   *       - Secret Sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: path
   *         description: The path of a folder from an earlier answer. Empty lists the top.
   *         schema:
   *           type: string
   *       - in: query
   *         name: search
   *         description: Part of a name.
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The items, at most 100. truncated says there were more.
   *       400:
   *         description: The path is not one of this source.
   *       404:
   *         description: No such source.
   *       409:
   *         description: The caller has to unlock their vault first.
   *       429:
   *         description: Too many requests.
   *       502:
   *         description: The source could not be reached, or refused with denied set.
   */
  router.get(
    "/:id/items",
    requireCredentials("view") as never,
    async (req: Request, res: Response) => {
      try {
        const opened = await openForPicking(req, res);
        if (!opened) return;
        const { provider, target, refer } = opened;
        const items = await provider.listItems(ctx.fetch, target, {
          path: queryText(req.query.path, 2000),
          search: queryText(req.query.search, 200),
        });
        res.json({
          items: items
            .sort(byTypeThenName)
            .slice(0, PICK_LIMIT)
            .map((item) => ({
              ...item,
              reference: item.reference && refer(item.reference),
              username: item.username && refer(item.username),
              password: item.password && refer(item.password),
            })),
          truncated: items.length > PICK_LIMIT,
        });
      } catch (error) {
        pickFailed(res, error);
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/secret-sources/{id}/fields:
   *   get:
   *     summary: The fields of one item in a secret source
   *     description: Names and references of the fields that hold something. Never returns a secret value.
   *     tags:
   *       - Secret Sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: item
   *         required: true
   *         description: The path of an item from the items route.
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The fields.
   *       400:
   *         description: The item is not one of this source, or has no fields to list.
   *       404:
   *         description: No such source.
   *       409:
   *         description: The caller has to unlock their vault first.
   *       429:
   *         description: Too many requests.
   *       502:
   *         description: The source could not be reached, or refused with denied set.
   */
  router.get(
    "/:id/fields",
    requireCredentials("view") as never,
    async (req: Request, res: Response) => {
      try {
        const opened = await openForPicking(req, res);
        if (!opened) return;
        const { provider, target, refer } = opened;
        if (!provider.listFields) {
          return res
            .status(400)
            .json({ error: "Items of this source have no fields" });
        }
        const fields = await provider.listFields(
          ctx.fetch,
          target,
          queryText(req.query.item, 2000),
        );
        res.json({
          fields: fields.map(({ name, reference }) => ({
            name,
            reference: refer(reference),
          })),
        });
      } catch (error) {
        pickFailed(res, error);
      }
    },
  );
}
