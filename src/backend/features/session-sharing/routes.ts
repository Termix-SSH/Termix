import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response, Router } from "express";
import {
  SHARE_PROTOCOLS,
  type ActiveShare,
  type IncomingShare,
  type ResolvedShare,
  type ShareProtocol,
} from "../../../types/session-sharing/api.js";
import { createCurrentUserRepository } from "../../database/repositories/factory.js";
import { getAuditUsername } from "../../audit/audit-logger.js";
import { forgiveHit, hit } from "../../http/rate-limit.js";
import type { FeatureContext } from "../types.js";
import { viewerOf, type ShareAudit } from "./audit.js";
import { endSession, liveSession, viewerToken } from "./live.js";
import type { ShareRepository, ShareRow } from "./repository.js";
import { checkPassword, hashPassword, newToken } from "./secrets.js";
import type { Viewer, Visits } from "./visits.js";

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_HOURS = 1;
const MIN_HOURS = 0.25;
const MAX_HOURS = 24 * 30;
const MIN_PASSWORD = 6;
const MAX_PASSWORD = 200;
const GONE = "Link not found or expired";
/** Per address. */
const OPENS = { max: 30, windowMs: 60_000 };
/** Per share, so guessing from many addresses is no faster. */
const WRONG_PASSWORDS = { max: 20, windowMs: 10 * 60_000 };

const userIdOf = (req: Request) =>
  (req as Request & { userId?: string }).userId ?? "";

/** An http(s) base for guest links, or null when unset or not a web address. */
export function normalizePublicUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

/** When a share ends. Null for something that is not a number. */
export function expiryFrom(hours: unknown, now = Date.now()): string | null {
  const wanted = hours ?? DEFAULT_HOURS;
  if (typeof wanted !== "number" || !Number.isFinite(wanted)) return null;
  const kept = Math.min(Math.max(wanted, MIN_HOURS), MAX_HOURS);
  return new Date(now + kept * HOUR_MS).toISOString();
}

interface ShareRequest {
  protocol: ShareProtocol;
  hostId: number;
  sessionId: string;
  tabInstanceId: string | null;
  shareType: ActiveShare["shareType"];
  targetUserId: string | null;
  permissionLevel: ActiveShare["permissionLevel"];
  expiresAt: string;
  password: string | null;
}

/** What a new share should be, or why that can't be read. */
function readShareRequest(raw: unknown): ShareRequest | string {
  const body = (raw ?? {}) as Record<string, unknown>;
  const protocol = body.protocol as ShareProtocol;
  const hostId = Number(body.hostId);
  const { shareType, sessionId, tabInstanceId } = body;
  const permissionLevel = body.permissionLevel ?? "read-only";
  const password = body.password ?? null;
  const expiresAt = expiryFrom(body.expiryHours);
  if (!SHARE_PROTOCOLS.includes(protocol)) return "Invalid protocol";
  if (!Number.isSafeInteger(hostId)) return "Invalid hostId";
  if (typeof sessionId !== "string" || !sessionId) return "Invalid sessionId";
  if (shareType !== "link" && shareType !== "user") return "Invalid shareType";
  if (permissionLevel !== "read-only" && permissionLevel !== "read-write") {
    return "Invalid permissionLevel";
  }
  if (!expiresAt) return "Invalid expiryHours";
  if (password !== null && !isSharePassword(password, shareType)) {
    return "Invalid password";
  }
  return {
    protocol,
    hostId,
    sessionId,
    tabInstanceId: typeof tabInstanceId === "string" ? tabInstanceId : null,
    shareType,
    targetUserId: shareType === "user" ? String(body.targetUserId ?? "") : null,
    permissionLevel,
    expiresAt,
    password,
  };
}

/** Only a link has a password. */
function isSharePassword(value: unknown, shareType: string): value is string {
  return (
    shareType === "link" &&
    typeof value === "string" &&
    value.length >= MIN_PASSWORD &&
    value.length <= MAX_PASSWORD
  );
}

export function registerRoutes(
  router: Router,
  ctx: Pick<FeatureContext, "log" | "permissions" | "settings">,
  deps: {
    repository: ShareRepository;
    visits: Visits;
    enabled: () => Promise<boolean>;
    hostAllows: (hostId: number) => Promise<boolean>;
    allowed: (share: ShareRow, viewer: Viewer) => Promise<boolean>;
    audit: ShareAudit;
  },
): void {
  const { repository, visits, audit } = deps;
  const handle =
    (what: string, run: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response) => {
      run(req, res).catch((error: unknown) => {
        ctx.log.error(`Failed to ${what}`, error);
        if (!res.headersSent) {
          res.status(500).json({ error: `Failed to ${what}` });
        }
      });
    };

  async function letIn(
    share: ShareRow,
    viewer: Viewer,
  ): Promise<ResolvedShare> {
    return {
      protocol: share.protocol,
      permissionLevel: share.permissionLevel,
      token: await viewerToken(share, visits.issue(share.id, viewer)),
    };
  }

  /**
   * @openapi
   * /plugin-api/session-sharing/resolve/{linkToken}:
   *   get:
   *     summary: Open a share link
   *     description: No login. Says how to join the shared session, or that the link has a password. Never says anything about the host or its owner.
   *     tags:
   *       - Session Sharing
   *     security: []
   *     parameters:
   *       - in: path
   *         name: linkToken
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: The session type, view only or control, and a token that opens the session once. Or only passwordRequired.
   *       404:
   *         description: The link does not exist, expired or was ended, or its session is over.
   *       429:
   *         description: Too many requests
   *   post:
   *     summary: Open a share link with its password
   *     description: No login. Like GET, for a link with a password.
   *     tags:
   *       - Session Sharing
   *     security: []
   *     parameters:
   *       - in: path
   *         name: linkToken
   *         required: true
   *         schema: { type: string }
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               password: { type: string }
   *     responses:
   *       200:
   *         description: The session type, view only or control, and a token that opens the session once.
   *       403:
   *         description: Wrong password
   *       404:
   *         description: The link does not exist, expired or was ended, or its session is over.
   *       429:
   *         description: Too many requests, or too many wrong passwords for this link
   */
  const resolve = handle("open the shared session", async (req, res) => {
    // A signed in browser is still only a guest here.
    const viewer = { ...viewerOf(req), userId: null };
    if (hit(`share-open:${viewer.ipAddress ?? ""}`, OPENS)) {
      return res.status(429).json({ error: "Too many requests" });
    }
    const share = await repository.findByLinkToken(
      String(req.params.linkToken),
    );
    if (
      !share ||
      !(await deps.allowed(share, viewer)) ||
      !liveSession(share.protocol, share.sessionId)
    ) {
      return res.status(404).json({ error: GONE });
    }
    if (share.passwordHash) {
      const password: unknown = req.body?.password;
      if (typeof password !== "string" || !password) {
        return res.json({ passwordRequired: true });
      }
      const tries = `share-password:${share.id}`;
      // Counted before the check, so a burst can't slip past the limit.
      if (hit(tries, WRONG_PASSWORDS)) {
        return res.status(429).json({ error: "Too many requests" });
      }
      if (
        password.length > MAX_PASSWORD ||
        !(await checkPassword(password, share.passwordHash))
      ) {
        audit("wrong_password", share, viewer);
        return res.status(403).json({ error: "Wrong password" });
      }
      forgiveHit(tries);
    }
    res.json(await letIn(share, viewer));
  });
  router.get("/resolve/:linkToken", resolve);
  router.post("/resolve/:linkToken", resolve);

  router.use((req: Request, res: Response, next: NextFunction) => {
    ctx.permissions
      .has(userIdOf(req), "use")
      .then((may) =>
        may
          ? next()
          : res
              .status(403)
              .json({ error: "Permission session-sharing.use is required" }),
      )
      .catch(next);
  });

  /**
   * @openapi
   * /plugin-api/session-sharing/create:
   *   post:
   *     summary: Share a live session
   *     description: Makes a link, or shares with one Termix user. The caller must be the one who opened the session.
   *     tags:
   *       - Session Sharing
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [hostId, sessionId, protocol, shareType]
   *             properties:
   *               hostId: { type: integer }
   *               sessionId: { type: string }
   *               tabInstanceId: { type: string }
   *               protocol: { type: string, enum: [ssh, rdp, vnc, ard, telnet, rustdesk] }
   *               shareType: { type: string, enum: [link, user] }
   *               targetUserId: { type: string }
   *               permissionLevel: { type: string, enum: [read-only, read-write], default: read-only }
   *               expiryHours: { type: number, minimum: 0.25, maximum: 720, default: 1 }
   *               password: { type: string, minLength: 6, maxLength: 200, description: Links only. }
   *     responses:
   *       200:
   *         description: The share id, when it ends, and for a link its token. The token is not shown again.
   *       400:
   *         description: Invalid request
   *       403:
   *         description: Sharing is off for this host, or the session is not the caller's
   */
  router.post(
    "/create",
    handle("share the session", async (req, res) => {
      const userId = userIdOf(req);
      const bad = (error: string) => res.status(400).json({ error });
      const wanted = readShareRequest(req.body);
      if (typeof wanted === "string") return bad(wanted);
      const { protocol, hostId, sessionId, password, targetUserId } = wanted;

      const session = liveSession(protocol, sessionId);
      // The host too, or its own sharing switch could be stepped around.
      if (session?.userId !== userId || session.hostId !== hostId) {
        return res.status(403).json({ error: "This is not your live session" });
      }
      if (!(await deps.hostAllows(hostId))) {
        return res
          .status(403)
          .json({ error: "Sharing is off for this host", code: "SHARING_OFF" });
      }

      if (
        targetUserId !== null &&
        (targetUserId === userId ||
          !(await ctx.permissions.has(targetUserId, "use")))
      ) {
        return bad("Can't share with this user");
      }

      const { password: _password, ...share } = wanted;
      const linkToken = wanted.shareType === "link" ? newToken() : null;
      const id = randomUUID();
      await repository.create({
        ...share,
        id,
        ownerUserId: userId,
        linkToken,
        passwordHash: password === null ? null : await hashPassword(password),
      });
      const created = await repository.findById(id);
      if (created) audit("created", created, viewerOf(req));
      res.json({ shareId: id, linkToken, expiresAt: wanted.expiresAt });
    }),
  );

  const listOwn = async (userId: string, hostId?: number) => {
    const rows = (await repository.listActiveByOwner(userId)).filter(
      (row) =>
        row.shareType !== "room" &&
        (hostId === undefined || row.hostId === hostId) &&
        liveSession(row.protocol, row.sessionId),
    );
    return Promise.all(
      rows.map(async (row): Promise<ActiveShare> => {
        const viewers = visits.viewers(row.id);
        return {
          id: row.id,
          hostId: row.hostId,
          sessionId: row.sessionId,
          protocol: row.protocol,
          shareType: row.shareType as ActiveShare["shareType"],
          targetUserId: row.targetUserId,
          targetUsername: row.targetUserId
            ? await getAuditUsername(row.targetUserId)
            : null,
          permissionLevel: row.permissionLevel,
          hasPassword: !!row.passwordHash,
          createdAt: row.createdAt,
          expiresAt: row.expiresAt,
          watching: viewers.length,
          viewers: viewers.map(({ userId, label, ipAddress }) =>
            userId ? label : ipAddress || label,
          ),
        };
      }),
    );
  };

  /**
   * @openapi
   * /plugin-api/session-sharing/active:
   *   get:
   *     summary: List the caller's shares
   *     description: Shares of sessions that are still open, newest first, each with how many people are watching (watching) and their names, or a guest's address (viewers).
   *     tags:
   *       - Session Sharing
   *     responses:
   *       200:
   *         description: The shares
   */
  router.get(
    "/active",
    handle("list the shares", async (req, res) => {
      res.json({ shares: await listOwn(userIdOf(req)) });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-sharing/host/{hostId}/active:
   *   get:
   *     summary: List the caller's shares on one host
   *     tags:
   *       - Session Sharing
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200:
   *         description: The shares
   *       400:
   *         description: Invalid host id
   */
  router.get(
    "/host/:hostId/active",
    handle("list the shares", async (req, res) => {
      const hostId = Number(req.params.hostId);
      if (!Number.isSafeInteger(hostId) || hostId <= 0) {
        return res.status(400).json({ error: "Invalid host id" });
      }
      res.json({ shares: await listOwn(userIdOf(req), hostId) });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-sharing/shared-with-me:
   *   get:
   *     summary: List the live sessions other people shared with the caller
   *     tags:
   *       - Session Sharing
   *     responses:
   *       200:
   *         description: The sessions
   */
  router.get(
    "/shared-with-me",
    handle("list the shared sessions", async (req, res) => {
      const viewer = viewerOf(req);
      const incoming: IncomingShare[] = [];
      for (const row of await repository.listActiveForTarget(userIdOf(req))) {
        const session = liveSession(row.protocol, row.sessionId);
        if (!session || !(await deps.allowed(row, viewer))) continue;
        incoming.push({
          shareId: row.id,
          protocol: row.protocol,
          hostName: (await repository.hostName(row.hostId)) ?? session.hostName,
          sharedByUsername: await getAuditUsername(row.ownerUserId),
          permissionLevel: row.permissionLevel,
          expiresAt: row.expiresAt,
        });
      }
      res.json(incoming);
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-sharing/public-url:
   *   get:
   *     summary: Get what a share link needs
   *     description: Whether an admin allows sharing, and the address guests open when it is not the one the link is made from.
   *     tags:
   *       - Session Sharing
   *     responses:
   *       200:
   *         description: enabled, and url or null
   */
  router.get(
    "/public-url",
    handle("read the sharing settings", async (_req, res) => {
      res.json({
        enabled: await deps.enabled(),
        url: normalizePublicUrl(await ctx.settings.get("publicUrl")),
      });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-sharing/directory:
   *   get:
   *     summary: List the users a session can be shared with
   *     tags:
   *       - Session Sharing
   *     responses:
   *       200:
   *         description: Each user's id and name
   */
  router.get(
    "/directory",
    handle("list the users", async (req, res) => {
      const [users, may] = await Promise.all([
        createCurrentUserRepository().listAll(),
        ctx.permissions.usersWith("use"),
      ]);
      res.json({
        users: users
          .filter((user) => may.has(user.id) && user.id !== userIdOf(req))
          .map(({ id, username }) => ({ id, username }))
          .sort((a, b) => a.username.localeCompare(b.username)),
      });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-sharing/{shareId}/join:
   *   post:
   *     summary: Open a session that was shared with the caller
   *     tags:
   *       - Session Sharing
   *     parameters:
   *       - in: path
   *         name: shareId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: The session type, view only or control, and a token that opens the session once.
   *       404:
   *         description: Nothing by that id is shared with the caller, or it ended.
   */
  router.post(
    "/:shareId/join",
    handle("open the shared session", async (req, res) => {
      const userId = userIdOf(req);
      const share = await repository.findActiveById(String(req.params.shareId));
      const viewer = viewerOf(req, await getAuditUsername(userId));
      if (
        share?.shareType !== "user" ||
        share.targetUserId !== userId ||
        !(await deps.allowed(share, viewer)) ||
        !liveSession(share.protocol, share.sessionId)
      ) {
        return res.status(404).json({ error: "Share not found or expired" });
      }
      res.json(await letIn(share, viewer));
    }),
  );

  /** The caller's own share, or any for an admin. Else a 404. */
  async function ownShare(req: Request, res: Response) {
    const share = await repository.findById(String(req.params.shareId));
    if (
      share &&
      (share.ownerUserId === userIdOf(req) ||
        (await ctx.permissions.has(userIdOf(req), "admin.sessions.manage")))
    ) {
      return share;
    }
    res.status(404).json({ error: "Share not found" });
    return null;
  }

  /**
   * @openapi
   * /plugin-api/session-sharing/{shareId}:
   *   delete:
   *     summary: End a share
   *     description: Cuts off everyone who joined through it. The session itself goes on. The owner of the share, or an admin.
   *     tags:
   *       - Session Sharing
   *     parameters:
   *       - in: path
   *         name: shareId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: The share ended
   *       404:
   *         description: Share not found
   */
  router.delete(
    "/:shareId",
    handle("end the share", async (req, res) => {
      const share = await ownShare(req, res);
      if (!share) return;
      visits.end(share.id);
      await repository.revoke(share.id);
      if (!share.revokedAt) audit("ended", share, viewerOf(req));
      res.json({ success: true });
    }),
  );

  /**
   * @openapi
   * /plugin-api/session-sharing/{shareId}/end:
   *   post:
   *     summary: End a shared session for everyone
   *     description: Ends the share and closes the session, for its owner too. Only the owner.
   *     tags:
   *       - Session Sharing
   *     parameters:
   *       - in: path
   *         name: shareId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: The session ended
   *       404:
   *         description: Share not found
   */
  router.post(
    "/:shareId/end",
    handle("end the session", async (req, res) => {
      const share = await repository.findById(String(req.params.shareId));
      if (share?.ownerUserId !== userIdOf(req)) {
        return res.status(404).json({ error: "Share not found" });
      }
      visits.end(share.id);
      await repository.revoke(share.id);
      await endSession(share.protocol, share.sessionId);
      if (!share.revokedAt) audit("ended", share, viewerOf(req));
      res.json({ success: true });
    }),
  );
}
