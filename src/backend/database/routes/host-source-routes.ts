import type { Request, RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import type {
  HostSourceInfo,
  SourceListing,
  SourceMessage,
  SourceTypeInfo,
} from "../../../types/host-sources.js";
import {
  readFields,
  readPicks,
  readSettings,
  SourceInputError,
} from "../../hosts/sources/input.js";
import { createMatcher, sourceFolder } from "../../hosts/sources/reconcile.js";
import { listSourceTypes, sourceType } from "../../hosts/sources/registry.js";
import {
  isSourceRunning,
  sourceConfig,
  startSourceJob,
  usableType,
} from "../../hosts/sources/run.js";
import { DEFAULT_USERNAME, SourceError } from "../../hosts/sources/types.js";
import { runAsActor } from "../../plugins/actor.js";
import { isLinkedDesktop } from "../../plugins/manage.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { sshLogger } from "../../logging/logger.js";
import { createCurrentHostSourceRepository } from "../repositories/factory.js";
import type {
  HostSourceLinkRecord,
  HostSourceRecord,
} from "../repositories/host-source-repository.js";

interface HostSourceRoutesDeps {
  authenticateJWT: RequestHandler;
  requireViewPermission: RequestHandler;
  requireCreatePermission: RequestHandler;
  requireDataAccess: RequestHandler;
}

function parseMessage(value: string | null): SourceMessage | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as SourceMessage;
  } catch {
    return { key: "hostSources.error.failed" };
  }
}

function toInfo(
  source: HostSourceRecord,
  links: HostSourceLinkRecord[],
  savedSecrets: string[],
): HostSourceInfo {
  const hosts = links.filter((link) => link.hostId !== null);
  return {
    id: source.id,
    type: source.type,
    name: source.name,
    config: sourceConfig(source),
    savedSecrets,
    authType: source.authType,
    credentialId: source.credentialId,
    username: source.username ?? "",
    folder: source.folder ?? "",
    placement: source.placement,
    keepInSync: source.keepInSync,
    intervalMinutes: source.intervalMinutes,
    onGone: source.onGone,
    lastSyncAt: source.lastSyncAt,
    lastStatus: source.lastStatus,
    lastError: parseMessage(source.lastError),
    running: isSourceRunning(source.id),
    available: sourceType(source.type) !== null,
    hosts: hosts.length,
    gone: hosts.filter((link) => link.goneAt !== null).length,
  };
}

export function registerHostSourceRoutes(
  router: Router,
  {
    authenticateJWT,
    requireViewPermission,
    requireCreatePermission,
    requireDataAccess,
  }: HostSourceRoutesDeps,
): void {
  const read = [authenticateJWT, requireViewPermission];
  const write = [authenticateJWT, requireCreatePermission, requireDataAccess];

  const route =
    (
      what: string,
      handler: (
        req: AuthenticatedRequest,
        res: Response,
        userId: string,
      ) => Promise<unknown>,
    ): RequestHandler =>
    async (req: Request, res: Response) => {
      const authReq = req as AuthenticatedRequest & {
        apiKeyGrant?: { hostIds: number[] | null };
      };
      // A source can reach and add hosts the key was not made for.
      if (authReq.apiKeyGrant?.hostIds) {
        res
          .status(403)
          .json({ error: "This API key is limited to some hosts" });
        return;
      }
      try {
        await handler(authReq, res, authReq.userId);
      } catch (error) {
        if (error instanceof SourceInputError) {
          res.status(400).json({ error: error.message, field: error.field });
          return;
        }
        if (error instanceof SourceError) {
          res
            .status(422)
            .json({ error: "The source refused", message: error.toMessage() });
          return;
        }
        sshLogger.error(`Host sources: could not ${what}`, error, {
          operation: "host_source_route",
          error: getErrorMessage(error),
        });
        res.status(500).json({ error: `Could not ${what}` });
      }
    };

  /** A linked desktop gets its hosts from the server, which has the sources. */
  const notLinked: RequestHandler = async (_req, res, next) => {
    if (await isLinkedDesktop()) {
      res.status(409).json({
        error: "Host sources are managed on the linked server",
        code: "LINKED_DESKTOP",
      });
      return;
    }
    next();
  };

  const own = async (
    req: Request,
    res: Response,
    userId: string,
  ): Promise<HostSourceRecord | null> => {
    const id = Number(req.params.id);
    const source = Number.isInteger(id)
      ? await createCurrentHostSourceRepository().findForUser(userId, id)
      : null;
    if (!source) res.status(404).json({ error: "Source not found" });
    return source;
  };

  const audit = async (
    req: Request,
    userId: string,
    action: string,
    source: Pick<HostSourceRecord, "id" | "name" | "type">,
  ) => {
    const { ipAddress, userAgent } = getRequestMeta(req);
    await logAudit({
      userId,
      username: await getAuditUsername(userId),
      action,
      resourceType: "host_source",
      resourceId: String(source.id),
      resourceName: source.name,
      details: JSON.stringify({ type: source.type }),
      ipAddress,
      userAgent,
      success: true,
    });
  };

  const infoOf = async (source: HostSourceRecord): Promise<HostSourceInfo> => {
    const store = createCurrentHostSourceRepository();
    return toInfo(
      source,
      await store.listLinks([source.id]),
      Object.keys(store.openSecrets(source)),
    );
  };

  /**
   * @openapi
   * /host/sources/types:
   *   get:
   *     summary: List the host source types
   *     description: What hosts can be imported from and kept in sync with, with each type's form fields. A type is there while its feature is on.
   *     tags:
   *       - Host sources
   *     responses:
   *       200:
   *         description: The types.
   */
  router.get(
    "/sources/types",
    ...read,
    route("list the source types", async (_req, res) => {
      const types: SourceTypeInfo[] = listSourceTypes().map((type) => ({
        id: type.id,
        nameKey: type.nameKey,
        fields: type.fields,
        defaultUsername: type.defaultUsername ?? DEFAULT_USERNAME,
        parentLabelKey: type.parentLabelKey ?? null,
      }));
      res.json({ types });
    }),
  );

  /**
   * @openapi
   * /host/sources:
   *   get:
   *     summary: List your host sources
   *     description: Every source of the signed-in user with its settings, host count and last sync. Secrets are never returned, only the names of the ones that are saved. `linked` is true on a desktop that gets its hosts from a server, which then has the sources.
   *     tags:
   *       - Host sources
   *     responses:
   *       200:
   *         description: The sources.
   */
  router.get(
    "/sources",
    ...read,
    requireDataAccess,
    route("list the sources", async (_req, res, userId) => {
      const store = createCurrentHostSourceRepository();
      const sources = await store.listByUser(userId);
      const links = await store.listLinks(sources.map((source) => source.id));
      res.json({
        linked: await isLinkedDesktop(),
        sources: sources.map((source) =>
          toInfo(
            source,
            links.filter((link) => link.sourceId === source.id),
            Object.keys(store.openSecrets(source)),
          ),
        ),
      });
    }),
  );

  /**
   * @openapi
   * /host/sources/of/{hostId}:
   *   get:
   *     summary: Get the source of a host
   *     description: The source of the signed-in user that keeps this host in sync, or null.
   *     tags:
   *       - Host sources
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The source, or null.
   */
  router.get(
    "/sources/of/:hostId",
    ...read,
    route("read the source of a host", async (req, res, userId) => {
      const hostId = Number(req.params.hostId);
      const found = Number.isInteger(hostId)
        ? await createCurrentHostSourceRepository().findLinkOfHost(
            userId,
            hostId,
          )
        : null;
      res.json({
        source: found && {
          sourceId: found.source.id,
          name: found.source.name,
          type: found.source.type,
          gone: found.link.goneAt !== null,
        },
      });
    }),
  );

  /**
   * @openapi
   * /host/sources/preview:
   *   post:
   *     summary: Test a source and list its machines
   *     description: Connects with the given settings and lists what is there, with the host each machine already is. Nothing is saved. Send the id of a saved source to use its saved secrets for the ones left empty. Requires hosts.create.
   *     tags:
   *       - Host sources
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [type, config]
   *             properties:
   *               id:
   *                 type: integer
   *               type:
   *                 type: string
   *               name:
   *                 type: string
   *               folder:
   *                 type: string
   *               config:
   *                 type: object
   *     responses:
   *       200:
   *         description: The machines, and the folder new hosts go in.
   *       400:
   *         description: A field is missing or wrong.
   *       404:
   *         description: No such source.
   *       409:
   *         description: This desktop gets its hosts from a linked server.
   *       422:
   *         description: The source could not be read, with the reason.
   */
  router.post(
    "/sources/preview",
    ...write,
    notLinked,
    route("read the source", async (req, res, userId) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const store = createCurrentHostSourceRepository();
      const saved =
        body.id === undefined || body.id === null
          ? null
          : await store.findForUser(userId, Number(body.id) || 0);
      if (body.id && !saved) {
        res.status(404).json({ error: "Source not found" });
        return;
      }
      const listing = await runAsActor(
        userId,
        "request",
        async (): Promise<SourceListing> => {
          const type = await usableType(
            userId,
            saved?.type ?? String(body.type ?? ""),
          );
          const { config, secrets } = readFields(
            type,
            body,
            saved && {
              config: sourceConfig(saved),
              secrets: store.openSecrets(saved),
            },
          );
          const found = await type.list({
            userId,
            config,
            secrets,
            quick: true,
            known: new Set(),
          });
          const name = typeof body.name === "string" ? body.name.trim() : "";
          const source = {
            id: saved?.id ?? 0,
            userId,
            type: type.id,
            name: name || saved?.name || "",
            folder: typeof body.folder === "string" ? body.folder : "",
          };
          const matcher = await createMatcher({
            source,
            config,
            type,
            listing: found,
            store,
          });
          return {
            folder: sourceFolder({ ...source, folder: "" }, found),
            machines: found.machines.map((machine) => {
              const link = matcher.links.get(machine.id);
              const match = matcher.find(machine);
              const host =
                match && match !== "elsewhere" ? match.host : undefined;
              return {
                id: machine.id,
                name: machine.name || machine.id,
                address: machine.addresses[0] ?? null,
                system: machine.system ?? null,
                state: machine.state ?? null,
                parent: machine.parent?.name ?? null,
                hostId: host?.id ?? null,
                hostName: host ? host.name || host.ip : null,
                optional: machine.optional === true,
                status:
                  match === "elsewhere"
                    ? "elsewhere"
                    : match?.by === "link"
                      ? "linked"
                      : link && !link.waiting
                        ? "skipped"
                        : "new",
              };
            }),
          };
        },
      );
      res.json(listing);
    }),
  );

  /**
   * @openapi
   * /host/sources:
   *   post:
   *     summary: Add a host source
   *     description: Saves the source and starts importing the picked machines as a job. Without picks nothing is imported yet. Requires hosts.create.
   *     tags:
   *       - Host sources
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [type, name, config]
   *             properties:
   *               type:
   *                 type: string
   *               name:
   *                 type: string
   *               config:
   *                 type: object
   *                 description: The type's own fields, see GET /host/sources/types.
   *               authType:
   *                 type: string
   *                 description: How to log in to new hosts. A password or key goes in a credential.
   *               credentialId:
   *                 type: integer
   *                 nullable: true
   *               username:
   *                 type: string
   *               folder:
   *                 type: string
   *               placement:
   *                 type: string
   *                 enum: [folder, group, parent]
   *               keepInSync:
   *                 type: boolean
   *               intervalMinutes:
   *                 type: integer
   *                 minimum: 5
   *                 maximum: 10080
   *               onGone:
   *                 type: string
   *                 enum: [keep, tag, delete]
   *               picks:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       201:
   *         description: The saved source.
   *       400:
   *         description: A field is missing or wrong.
   *       409:
   *         description: This desktop gets its hosts from a linked server.
   *       422:
   *         description: The type is off, or you may not use it.
   */
  router.post(
    "/sources",
    ...write,
    notLinked,
    route("save the source", async (req, res, userId) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const type = await usableType(userId, String(body.type ?? ""));
      const { config, secrets } = readFields(type, body);
      const settings = await readSettings(userId, body);
      const picks = readPicks(body.picks);
      const source = await createCurrentHostSourceRepository().create({
        ...settings,
        userId,
        type: type.id,
        config: JSON.stringify(config),
        secrets:
          Object.keys(secrets).length > 0 ? JSON.stringify(secrets) : null,
      });
      await audit(req, userId, "create_host_source", source);
      await runAsActor(userId, "request", async () => type.added?.(config));
      if (picks) startSourceJob(source, picks);
      res.status(201).json({ source: await infoOf(source) });
    }),
  );

  /**
   * @openapi
   * /host/sources/{id}:
   *   patch:
   *     summary: Change a host source
   *     description: Takes the same fields as adding one, all of them. A secret left empty stays as it is. With picks the newly picked machines are imported as a job. Requires hosts.create.
   *     tags:
   *       - Host sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *     responses:
   *       200:
   *         description: The saved source.
   *       400:
   *         description: A field is missing or wrong.
   *       404:
   *         description: No such source.
   *       409:
   *         description: This desktop gets its hosts from a linked server.
   *       422:
   *         description: The type is off, or you may not use it.
   */
  router.patch(
    "/sources/:id",
    ...write,
    notLinked,
    route("save the source", async (req, res, userId) => {
      const saved = await own(req, res, userId);
      if (!saved) return;
      const store = createCurrentHostSourceRepository();
      const body = (req.body ?? {}) as Record<string, unknown>;
      const type = await usableType(userId, saved.type);
      const { config, secrets } = readFields(type, body, {
        config: sourceConfig(saved),
        secrets: store.openSecrets(saved),
      });
      const settings = await readSettings(userId, body);
      const picks = readPicks(body.picks);
      const source = await store.update(userId, saved.id, {
        ...settings,
        config: JSON.stringify(config),
        secrets:
          Object.keys(secrets).length > 0 ? JSON.stringify(secrets) : null,
        // The next failure is about the new settings.
        failCount: 0,
      });
      if (!source) {
        res.status(404).json({ error: "Source not found" });
        return;
      }
      await audit(req, userId, "update_host_source", source);
      if (picks) startSourceJob(source, picks);
      res.json({ source: await infoOf(source) });
    }),
  );

  /**
   * @openapi
   * /host/sources/{id}:
   *   delete:
   *     summary: Remove a host source
   *     description: Its hosts stay, they are only no longer kept in sync.
   *     tags:
   *       - Host sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Removed.
   *       404:
   *         description: No such source.
   */
  router.delete(
    "/sources/:id",
    ...write,
    notLinked,
    route("remove the source", async (req, res, userId) => {
      const source = await own(req, res, userId);
      if (!source) return;
      await createCurrentHostSourceRepository().delete(userId, source.id);
      await audit(req, userId, "delete_host_source", source);
      res.json({ success: true });
    }),
  );

  /**
   * @openapi
   * /host/sources/{id}/sync:
   *   post:
   *     summary: Sync a host source now
   *     description: Starts a job that updates the hosts of this source. New machines are added when Keep in sync is on. Requires hosts.create.
   *     tags:
   *       - Host sources
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       202:
   *         description: Started.
   *       404:
   *         description: No such source.
   *       409:
   *         description: Already being synced, or this desktop gets its hosts from a linked server.
   *       422:
   *         description: The type is off, or you may not use it.
   */
  router.post(
    "/sources/:id/sync",
    ...write,
    notLinked,
    route("start the sync", async (req, res, userId) => {
      const source = await own(req, res, userId);
      if (!source) return;
      await usableType(userId, source.type);
      if (!startSourceJob(source)) {
        res
          .status(409)
          .json({ error: "This source is already being synced", code: "BUSY" });
        return;
      }
      res.status(202).json({ started: true });
    }),
  );
}
