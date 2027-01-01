/**
 * The desktop's own sync routes, under /sync/link. They only exist in the
 * embedded desktop backend; on a server they answer 404.
 */

import express, { type Request, type Response } from "express";
import type {
  PluginSyncHost,
  SyncLinkInfo,
  SyncLinkPatch,
  SyncRow,
} from "../../plugins/sdk/backend.js";
import type { SyncHostExtras } from "../../sync/host.js";
import { SYNC_PROTOCOL_VERSION } from "./protocol.js";
import type { EngineManager } from "./engines.js";
import { nameOf } from "./engine-parts.js";
import {
  createClientHelpers,
  userOf,
  readHeaders,
  readBasicAuth,
  readClientCert,
} from "./client-helpers.js";
import { getErrorMessage } from "../../utils/error-message.js";

export function createClientRouter(
  host: PluginSyncHost & Pick<SyncHostExtras, "claimData" | "keepMine">,
  manager: EngineManager,
  deviceId: () => Promise<string | null>,
  log: {
    error: (message: string, meta?: unknown) => void;
    warn: (message: string, meta?: unknown) => void;
  },
  router: express.Router = express.Router(),
): express.Router {
  const guard = [
    host.sessions.desktopOnly() as express.RequestHandler,
    host.sessions.middleware() as express.RequestHandler,
  ];
  const { readTarget, problemFor, statusBody } = createClientHelpers(
    host,
    manager,
  );

  /**
   * Ends the link and what belonged to it. The data itself comes after: with
   * the link still there, a crash halfway through deleting it would look like
   * the user deleted it, and take it off the server too.
   */
  async function forgetLink(userId: string): Promise<void> {
    const link = await host.links.get(userId);
    if (link) {
      await host.replica.removeSharedCopies(userId);
      await host.links.remove(userId);
      // Data that stays is the same data when this account is linked again.
      await host.claimData(userId, link.remoteUserId);
    }
    await host.replica.records.deleteForUser(userId);
  }

  /** What to call rows on the Sync page, one of a host by the host's name. */
  function createNamer(userId: string): (row: SyncRow) => Promise<unknown> {
    let hosts: Promise<Map<string, unknown>> | null = null;
    const hostNames = async () => {
      const loaded = await host.replica
        .loadRows("hosts", userId, host.replica.resolvers(userId))
        .catch(() => null);
      return new Map(
        [...(loaded?.rows ?? [])].map(([id, row]) => [id, nameOf(row.wire)]),
      );
    };
    return async (row) => {
      const own = nameOf(row);
      if (own !== null || !row.hostSyncId) return own;
      hosts ??= hostNames();
      return (await hosts).get(String(row.hostSyncId)) ?? null;
    };
  }

  /** Signs this desktop out on the server, when it can be reached. */
  async function endSession(link: SyncLinkInfo): Promise<void> {
    await host.http
      .json(link, "/sync/v2/unlink", {
        method: "POST",
        body: {},
        timeoutMs: 10_000,
      })
      .catch(() => {});
  }

  /**
   * @openapi
   * /plugin-api/sync/link/status:
   *   get:
   *     summary: This desktop's link to a server
   *     description: Desktop only. Whether the app is linked, to which server and account, how syncing is going, and which kinds of data sync.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: The link status.
   */
  router.get("/link/status", ...guard, async (req: Request, res: Response) => {
    try {
      res.json(await statusBody(userOf(req)));
    } catch (error) {
      log.error("Failed to read sync status", error);
      res.status(500).json({ error: "Failed to read sync status" });
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/link/probe:
   *   post:
   *     summary: Check a server address before linking
   *     description: Desktop only. Tries the server with the given proxy settings and says what is in the way, if anything. On success the proxy settings are also applied to the desktop's browser session so the sign-in page loads.
   *     tags:
   *       - Sync
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [serverUrl]
   *             properties:
   *               serverUrl:
   *                 type: string
   *               customHeaders:
   *                 type: array
   *                 items:
   *                   type: object
   *               basicAuth:
   *                 type: object
   *               allowInvalidCertificate:
   *                 type: boolean
   *               clientCert:
   *                 type: object
   *     responses:
   *       200:
   *         description: The server's name and version, or the problem found.
   */
  router.post("/link/probe", ...guard, async (req: Request, res: Response) => {
    const target = await readTarget(req.body ?? {});
    if (!target) return res.json({ ok: false, problem: "invalid_url" });
    // A Termix server with the Sync plugin off answers 404 on /sync. Its login
    // methods route still answers, which tells it apart from another site.
    const notTermix = async () => {
      try {
        const methods = await host.http.json<{ methods?: unknown }>(
          target,
          "/users/auth/methods",
          { timeoutMs: 10_000 },
        );
        if (Array.isArray(methods?.methods))
          return { ok: false, problem: "sync_off" };
      } catch {
        // Not Termix after all.
      }
      return { ok: false, problem: "not_termix" };
    };
    try {
      const info = await host.http.json<{
        termix?: boolean;
        name?: string;
        version?: string;
        protocol?: number;
      }>(target, "/sync/v2/info", { timeoutMs: 15_000 });
      if (!info?.termix) return res.json(await notTermix());
      if (info.protocol !== SYNC_PROTOCOL_VERSION) {
        return res.json({
          ok: false,
          problem: "version_mismatch",
          version: info.version,
        });
      }
      await host.desktop
        .applyProxy({
          serverUrl: target.serverUrl,
          customHeaders: target.customHeaders ?? [],
          basicAuth: target.basicAuth ?? null,
          allowInvalidCertificate: !!target.allowInvalidCertificate,
          clientCert: target.clientCert ?? null,
        } as SyncLinkInfo)
        .catch(() => {});
      res.json({
        ok: true,
        serverUrl: target.serverUrl,
        name: info.name ?? "Termix",
        version: info.version ?? null,
      });
    } catch (error) {
      const problem = problemFor(error);
      const missing =
        host.http.isRemoteError(error) &&
        (error as { status?: number }).status === 404;
      res.json(
        problem.problem === "not_termix" || missing
          ? await notTermix()
          : { ok: false, ...problem },
      );
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/link/preview:
   *   get:
   *     summary: How much this desktop has that would sync
   *     description: Desktop only. Row counts per kind of data, shown before choosing whether to merge this desktop's data into the account or replace it.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: Counts per entity type.
   */
  router.get("/link/preview", ...guard, async (req: Request, res: Response) => {
    res.json({ counts: await host.replica.counts(userOf(req)) });
  });

  /**
   * @openapi
   * /plugin-api/sync/link/complete:
   *   post:
   *     summary: Link this desktop to a server account
   *     description: Desktop only. Takes the session from signing in to the server, trades it for a long-lived desktop session, and starts syncing. "merge" uploads this desktop's data into the account; "replace" deletes it here first and takes the account's.
   *     tags:
   *       - Sync
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [serverUrl, token]
   *             properties:
   *               serverUrl:
   *                 type: string
   *               token:
   *                 type: string
   *                 description: The session token from signing in on the server
   *               mode:
   *                 type: string
   *                 enum: [merge, replace]
   *               deviceName:
   *                 type: string
   *               serverName:
   *                 type: string
   *               customHeaders:
   *                 type: array
   *                 items:
   *                   type: object
   *               basicAuth:
   *                 type: object
   *               allowInvalidCertificate:
   *                 type: boolean
   *               clientCert:
   *                 type: object
   *     responses:
   *       200:
   *         description: Linked; the new status.
   *       400:
   *         description: Missing server or session.
   *       502:
   *         description: The server refused the session.
   */
  router.post(
    "/link/complete",
    ...guard,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      const body = req.body ?? {};
      const target = await readTarget(body);
      const token = typeof body.token === "string" ? body.token : "";
      const mode = body.mode === "replace" ? "replace" : "merge";
      if (!target || !token) {
        return res.status(400).json({ error: "Missing server or session" });
      }

      try {
        const deviceName =
          typeof body.deviceName === "string" && body.deviceName.trim()
            ? body.deviceName.trim()
            : host.desktop.deviceName();
        const linked = await host.http.json<{
          token: string;
          user: { id: string; username: string };
          server?: { version?: string | null };
        }>({ ...target, sessionToken: token }, "/sync/v2/link", {
          method: "POST",
          body: {
            deviceName,
            clientType: "desktop",
            deviceId: await deviceId(),
          },
        });

        const link = await manager.whileStopped(userId, async () => {
          await forgetLink(userId);
          if (mode === "replace") await host.replica.wipe(userId);
          await host.claimData(userId, linked.user.id);
          return host.links.create({
            userId,
            serverUrl: target.serverUrl,
            serverName:
              typeof body.serverName === "string" ? body.serverName : null,
            serverVersion: linked.server?.version ?? null,
            sessionToken: linked.token,
            customHeaders: target.customHeaders,
            basicAuth: target.basicAuth,
            allowInvalidCertificate: target.allowInvalidCertificate,
            clientCert: target.clientCert,
            remoteUserId: linked.user.id,
            remoteUsername: linked.user.username,
          });
        });
        await manager.applyProxy(link);
        manager.engineFor(userId).request(0);
        res.json(await statusBody(userId));
      } catch (error) {
        log.warn("Linking to a server failed", {
          error: getErrorMessage(error),
        });
        res.status(502).json({ ...problemFor(error) });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/sync/link/relogin:
   *   post:
   *     summary: Sign this desktop back in after its session ended
   *     description: Desktop only. Takes a new sign-in session for the same account and resumes syncing where it stopped.
   *     tags:
   *       - Sync
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [token]
   *             properties:
   *               token:
   *                 type: string
   *     responses:
   *       200:
   *         description: Signed in again; the new status.
   *       409:
   *         description: The sign-in was for a different account.
   */
  router.post(
    "/link/relogin",
    ...guard,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      const token = typeof req.body?.token === "string" ? req.body.token : "";
      const link = await host.links.get(userId);
      if (!link || !token) return res.status(400).json({ error: "Not linked" });
      try {
        const linked = await host.http.json<{
          token: string;
          user: { id: string; username: string };
        }>({ ...link, sessionToken: token }, "/sync/v2/link", {
          method: "POST",
          body: {
            deviceName: host.desktop.deviceName(),
            clientType: "desktop",
            deviceId: await deviceId(),
          },
        });
        if (link.remoteUserId && linked.user.id !== link.remoteUserId) {
          await endSession({ ...link, sessionToken: linked.token });
          return res.status(409).json({ error: "different_account" });
        }
        await host.links.update(
          {
            sessionToken: linked.token,
            status: "idle",
            lastError: null,
          },
          userId,
        );
        manager.engineFor(userId).request(0);
        res.json(await statusBody(userId));
      } catch (error) {
        res.status(502).json({ ...problemFor(error) });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/sync/link/unlink:
   *   post:
   *     summary: Unlink this desktop from its server
   *     description: Desktop only. Ends the desktop's session on the server when it can be reached. With keepData the synced data stays on this device as its own; otherwise it is deleted. Copies of what others shared with the account are always removed.
   *     tags:
   *       - Sync
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               keepData:
   *                 type: boolean
   *                 description: Defaults to true
   *     responses:
   *       200:
   *         description: Unlinked.
   */
  router.post("/link/unlink", ...guard, async (req: Request, res: Response) => {
    const keepData = req.body?.keepData !== false;
    const userId = userOf(req);
    const link = await host.links.get(userId);
    if (!link) return res.json(await statusBody(userId));
    try {
      await endSession(link);
      await manager.whileStopped(userId, async () => {
        await forgetLink(userId);
        if (!keepData) await host.replica.wipe(userId);
      });
      if ((await host.accounts.activeId()) === userId) {
        await host.desktop.applyProxy(null).catch(() => {});
      }
      res.json(await statusBody(userId));
    } catch (error) {
      log.error("Unlinking failed", error);
      res.status(500).json({ error: "Failed to unlink" });
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/link/sync:
   *   post:
   *     summary: Sync now
   *     description: Desktop only. Runs a sync pass and waits for it.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: The status after the pass.
   */
  router.post("/link/sync", ...guard, async (req: Request, res: Response) => {
    const userId = userOf(req);
    await manager.engineFor(userId).syncNow({ full: true });
    res.json(await statusBody(userId));
  });

  /**
   * @openapi
   * /plugin-api/sync/link/settings:
   *   put:
   *     summary: Change what syncs and how the server is reached
   *     description: Desktop only. disabledTypes lists the kinds of data that stay on this device. Proxy headers, basic auth and the client certificate left blank keep their saved values.
   *     tags:
   *       - Sync
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               disabledTypes:
   *                 type: array
   *                 items:
   *                   type: string
   *               customHeaders:
   *                 type: array
   *                 items:
   *                   type: object
   *               basicAuth:
   *                 type: object
   *               allowInvalidCertificate:
   *                 type: boolean
   *               clientCert:
   *                 type: object
   *     responses:
   *       200:
   *         description: The new status.
   *       400:
   *         description: Not linked.
   */
  router.put(
    "/link/settings",
    ...guard,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      const link = await host.links.get(userId);
      if (!link) return res.status(400).json({ error: "Not linked" });
      const body = req.body ?? {};
      const patch: SyncLinkPatch = {};

      if (Array.isArray(body.disabledTypes)) {
        const disabled = body.disabledTypes.filter(
          (type: unknown): type is string =>
            typeof type === "string" && type !== "accountProfile",
        );
        // The page only lists what this device or the server has right now.
        const { serverTypes } = manager.engineFor(userId).state;
        for (const type of link.disabledTypes) {
          const listed =
            host.entities.get(type) ||
            serverTypes.some((server) => server.type === type);
          if (!listed && !disabled.includes(type)) disabled.push(type);
        }
        const changed = new Set([
          ...disabled.filter(
            (type: string) => !link.disabledTypes.includes(type),
          ),
          ...link.disabledTypes.filter((type) => !disabled.includes(type)),
        ]);
        patch.disabledTypes = disabled;
        // A type switched back on is pulled again in full.
        patch.knownTypes = link.knownTypes.filter((type) => !changed.has(type));
      }
      if (Array.isArray(body.customHeaders)) {
        const saved = new Map(link.customHeaders.map((h) => [h.name, h.value]));
        const merged = (body.customHeaders as unknown[])
          .filter(
            (header): header is { name: string; value?: string } =>
              !!header &&
              typeof (header as { name?: unknown }).name === "string",
          )
          .map((header) => ({
            name: header.name,
            value: header.value || saved.get(header.name) || "",
          }))
          .filter((header) => header.value);
        patch.customHeaders = readHeaders(merged);
      }
      if (body.basicAuth === null) {
        patch.basicAuth = null;
      } else if (body.basicAuth && typeof body.basicAuth === "object") {
        const next = readBasicAuth(body.basicAuth);
        if (next && !next.password && link.basicAuth) {
          next.password = link.basicAuth.password;
        }
        patch.basicAuth = next;
      }
      if (typeof body.allowInvalidCertificate === "boolean") {
        patch.allowInvalidCertificate = body.allowInvalidCertificate;
      }
      if (body.clientCert === null) {
        patch.clientCert = null;
      } else if (body.clientCert && typeof body.clientCert === "object") {
        const next = readClientCert(body.clientCert);
        if (next) patch.clientCert = next;
      }

      let updated;
      try {
        updated = await host.links.update(patch, userId);
      } catch (error) {
        if (patch.clientCert) {
          return res.status(400).json({
            problem: "client_cert_invalid",
            message: getErrorMessage(error),
          });
        }
        throw error;
      }
      await manager.applyProxy(updated);
      manager.engineFor(userId).request(0);
      res.json(await statusBody(userId));
    },
  );

  /**
   * @openapi
   * /plugin-api/sync/link/conflicts:
   *   get:
   *     summary: Local edits that lost to a newer edit on the server
   *     description: Desktop only. The server's version was kept; each entry holds this device's version so it can be restored. The name is null for data there is only one of, like the preferences.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: The conflicts, oldest first.
   */
  router.get(
    "/link/conflicts",
    ...guard,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      const nameFor = createNamer(userId);
      const conflicts = [];
      for (const conflict of await host.replica.conflicts.list(userId)) {
        let row: SyncRow = {};
        try {
          row = JSON.parse(conflict.localRow);
        } catch {
          row = {};
        }
        conflicts.push({
          id: conflict.id,
          entityType: conflict.entityType,
          syncId: conflict.syncId,
          name: await nameFor(row),
          createdAt: conflict.createdAt,
        });
      }
      res.json({ conflicts });
    },
  );

  /**
   * @openapi
   * /plugin-api/sync/link/conflicts/{id}:
   *   post:
   *     summary: Settle a conflict
   *     description: Desktop only. keep "mine" puts this device's version back, and the next sync sends it to the server. keep "server" drops it.
   *     tags:
   *       - Sync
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
   *             required: [keep]
   *             properties:
   *               keep:
   *                 type: string
   *                 enum: [mine, server]
   *     responses:
   *       200:
   *         description: Settled.
   *       404:
   *         description: No such conflict.
   */
  async function settleConflict(
    userId: string,
    conflict: {
      id: number;
      entityType: string;
      syncId: string;
      localRow: string;
    },
    keep: unknown,
  ) {
    if (keep === "mine") {
      const entity = host.entities.get(conflict.entityType);
      if (entity && !entity.readOnly) {
        const row = JSON.parse(conflict.localRow) as SyncRow;
        await host.keepMine(conflict.entityType, userId, {
          ...row,
          syncId: conflict.syncId,
        });
      }
    }
    await host.replica.conflicts.delete(userId, conflict.id);
  }

  router.post(
    "/link/conflicts/:id",
    ...guard,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      const conflict = await host.replica.conflicts.get(
        userId,
        Number(req.params.id),
      );
      if (!conflict) return res.status(404).json({ error: "Not found" });
      try {
        await settleConflict(userId, conflict, req.body?.keep);
        manager.engineFor(userId).request(0);
        res.json({ success: true });
      } catch (error) {
        log.warn("Could not settle a sync conflict", {
          error: getErrorMessage(error),
        });
        res.status(500).json({ error: "Failed to settle conflict" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/sync/link/conflicts:
   *   post:
   *     summary: Settle every conflict
   *     description: Desktop only. keep "mine" puts this device's version of each one back, and the next sync sends them to the server. keep "server" drops them all.
   *     tags:
   *       - Sync
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               keep:
   *                 type: string
   *                 enum: [mine, server]
   *     responses:
   *       200:
   *         description: Settled. Holds how many were settled and how many failed.
   *       400:
   *         description: keep is not mine or server.
   */
  router.post(
    "/link/conflicts",
    ...guard,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      const keep = req.body?.keep;
      if (keep !== "mine" && keep !== "server") {
        return res.status(400).json({ error: "keep must be mine or server" });
      }
      let settled = 0;
      let failed = 0;
      for (const conflict of await host.replica.conflicts.list(userId)) {
        try {
          await settleConflict(userId, conflict, keep);
          settled++;
        } catch (error) {
          failed++;
          log.warn("Could not settle a sync conflict", {
            error: getErrorMessage(error),
          });
        }
      }
      manager.engineFor(userId).request(0);
      res.json({ success: failed === 0, settled, failed });
    },
  );

  /**
   * @openapi
   * /plugin-api/sync/link/errors:
   *   get:
   *     summary: What did not sync
   *     description: Desktop only. Each entry names the kind of data, the record and why it did not sync. The name is null when the record is not on this device. An empty syncId means a whole kind could not be read. A change the server refused is not sent again until it changes or is retried.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: What did not sync.
   */
  router.get("/link/errors", ...guard, async (req: Request, res: Response) => {
    const userId = userOf(req);
    const errors = await host.replica.records.listErrors(userId);
    const { failedTypes, failedNames } = manager.engineFor(userId).state;
    const names = new Map(failedNames);
    const resolvers = host.replica.resolvers(userId);
    const nameFor = createNamer(userId);
    for (const type of new Set(errors.map((record) => record.entityType))) {
      if (!host.entities.get(type)) continue;
      const loaded = await host.replica
        .loadRows(type, userId, resolvers)
        .catch(() => null);
      for (const [syncId, row] of loaded?.rows ?? []) {
        names.set(
          host.replica.records.key(type, syncId),
          await nameFor(row.wire),
        );
      }
    }
    res.json({
      errors: [
        ...[...failedTypes].map(([entityType, reason]) => ({
          entityType,
          syncId: "",
          reason,
        })),
        ...errors.map((record) => ({
          entityType: record.entityType,
          syncId: record.syncId,
          name:
            names.get(
              host.replica.records.key(record.entityType, record.syncId),
            ) ?? null,
          reason: record.error,
        })),
      ],
    });
  });

  /**
   * @openapi
   * /plugin-api/sync/link/errors/retry:
   *   post:
   *     summary: Try again what did not sync
   *     description: Desktop only. Clears every error, reads everything again and sends refused changes again.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: The status after the pass.
   */
  router.post(
    "/link/errors/retry",
    ...guard,
    async (req: Request, res: Response) => {
      const userId = userOf(req);
      await host.replica.records.clearErrors(userId);
      await manager.engineFor(userId).syncNow({ full: true });
      res.json(await statusBody(userId));
    },
  );

  /**
   * @openapi
   * /plugin-api/sync/link/session:
   *   get:
   *     summary: The linked server and session, for connecting to it directly
   *     description: Desktop only. Used when a host is set to connect through the server rather than from this device.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: The server address and session token, or nulls when not linked.
   */
  router.get("/link/session", ...guard, async (req: Request, res: Response) => {
    const link = await host.links.get(userOf(req));
    if (!link?.sessionToken || link.status === "signed_out") {
      return res.json({ serverUrl: null, token: null });
    }
    res.json({ serverUrl: link.serverUrl, token: link.sessionToken });
  });

  return router;
}
