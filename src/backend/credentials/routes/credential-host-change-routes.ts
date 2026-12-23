import type { AuthenticatedRequest } from "../../../types/index.js";
import type { Request, Response, Router } from "express";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import { passesFreshCheck } from "../../auth/fresh-check.js";
import { hit } from "../../http/rate-limit.js";
import { authLogger } from "../../logging/logger.js";
import { planChange } from "../change/eligible.js";
import { lookAtHost } from "../change/look.js";
import { newLoginFrom } from "../change/new-login.js";
import {
  ChangeError,
  continueChange,
  finishChange,
  listChanges,
  readChange,
  startChange,
  stopChange,
  type PublicChange,
} from "../change/runs.js";
import type { ChangeKind } from "../change/types.js";
import {
  authenticateJWT,
  permissionManager,
  requireDataAccess,
} from "./guards.js";

const LOOK_LIMIT = { max: 300, windowMs: 60_000 };
const MAX_HOSTS = 5000;

const ANSWERS: Record<ChangeError["code"], [number, string]> = {
  NOT_FOUND: [404, "Not found"],
  BLOCKED: [409, "This login can't be changed on these hosts"],
  NO_HOSTS: [400, "Pick at least one host"],
  SAME_LOGIN: [400, "The new login is the same as the old one"],
  RUNNING: [409, "This login is being changed already"],
  UNSURE: [409, "Termix does not know the login of every host yet"],
};

function fail(res: Response, error: unknown): void {
  if (error instanceof ChangeError) {
    const [status, text] = ANSWERS[error.code];
    res.status(status).json({
      error: text,
      code: `CHANGE_${error.code}`,
      ...(error.detail ? { reason: error.detail } : {}),
    });
    return;
  }
  authLogger.error("Changing a login on hosts failed", error, {
    operation: "credential_change_route",
  });
  res.status(500).json({ error: "Could not change the login" });
}

const kindOf = (value: unknown): ChangeKind | undefined =>
  value === "password" || value === "key" ? value : undefined;

const isId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;

async function audit(
  req: Request,
  action: string,
  change: PublicChange,
  details: Record<string, unknown>,
): Promise<void> {
  const { userId } = req as AuthenticatedRequest;
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action,
    resourceType: "credential",
    resourceId: String(change.credentialId),
    resourceName: change.name,
    details: JSON.stringify(details),
    ...getRequestMeta(req),
    success: true,
  });
}

/** Changing the password or key of a credential on the hosts that use it. */
export function registerCredentialHostChangeRoutes(router: Router): void {
  const guards = [
    authenticateJWT,
    permissionManager.requirePermission("credentials.edit"),
    permissionManager.requirePermission("hosts.edit"),
    requireDataAccess,
  ];

  /**
   * @openapi
   * /credentials/changes:
   *   get:
   *     summary: Password and key changes on hosts
   *     description: The caller's own changes, newest first, with how far each host got. No password or key is in the answer.
   *     tags:
   *       - Credentials
   *     responses:
   *       200:
   *         description: The changes. A host's state is waiting, changing, removing, done, kept (still has the old login) or unsure.
   *       500:
   *         description: Could not read them.
   */
  router.get("/changes", ...guards, async (req: Request, res: Response) => {
    try {
      res.json(await listChanges((req as AuthenticatedRequest).userId));
    } catch (error) {
      fail(res, error);
    }
  });

  /**
   * @openapi
   * /credentials/changes/{changeId}:
   *   get:
   *     summary: One password or key change
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: changeId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The change and its hosts.
   *       404:
   *         description: No such change, or it is someone else's.
   *       500:
   *         description: Could not read it.
   */
  router.get(
    "/changes/:changeId",
    ...guards,
    async (req: Request, res: Response) => {
      try {
        const { userId } = req as AuthenticatedRequest;
        res.json(await readChange(userId, String(req.params.changeId)));
      } catch (error) {
        fail(res, error);
      }
    },
  );

  /**
   * @openapi
   * /credentials/changes/{changeId}/continue:
   *   post:
   *     summary: Go on with a change
   *     description: Tries the hosts again that still have the old login. Asks for the caller's password or second factor again, and does not work with an API key.
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: changeId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               currentPassword:
   *                 type: string
   *     responses:
   *       200:
   *         description: The change, running again as a job.
   *       403:
   *         description: The fresh check is missing. The code says which.
   *       404:
   *         description: No such change.
   *       409:
   *         description: It is running already.
   *       500:
   *         description: Could not go on.
   */
  router.post(
    "/changes/:changeId/continue",
    ...guards,
    async (req: Request, res: Response) => {
      try {
        const { userId } = req as AuthenticatedRequest;
        const id = String(req.params.changeId);
        await readChange(userId, id);
        if (!(await passesFreshCheck(req, res))) return;
        const change = await continueChange(userId, id);
        await audit(req, "change_credential_on_hosts", change, {
          hosts: change.hosts.length,
          kind: change.kind,
          again: true,
        });
        res.json(change);
      } catch (error) {
        fail(res, error);
      }
    },
  );

  /**
   * @openapi
   * /credentials/changes/{changeId}/stop:
   *   post:
   *     summary: Stop a change
   *     description: Starts no more hosts. The ones being changed right now are seen through.
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: changeId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: It stops after the hosts it is on.
   *       404:
   *         description: No such change.
   *       500:
   *         description: Could not stop it.
   */
  router.post(
    "/changes/:changeId/stop",
    ...guards,
    async (req: Request, res: Response) => {
      try {
        const { userId } = req as AuthenticatedRequest;
        await stopChange(userId, String(req.params.changeId));
        res.json({ ok: true });
      } catch (error) {
        fail(res, error);
      }
    },
  );

  /**
   * @openapi
   * /credentials/changes/{changeId}/finish:
   *   post:
   *     summary: Finish a change
   *     description: Forgets the old login kept for it. What each host uses stays as it is.
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: changeId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               force:
   *                 type: boolean
   *                 description: Also when Termix does not know the login of every host.
   *     responses:
   *       200:
   *         description: Finished.
   *       404:
   *         description: No such change.
   *       409:
   *         description: It is running, or some hosts are unsure and force was not sent.
   *       500:
   *         description: Could not finish it.
   */
  router.post(
    "/changes/:changeId/finish",
    ...guards,
    async (req: Request, res: Response) => {
      try {
        const { userId } = req as AuthenticatedRequest;
        const id = String(req.params.changeId);
        const force = (req.body as { force?: unknown })?.force === true;
        const change = await readChange(userId, id);
        await finishChange(userId, id, force);
        await audit(req, "finish_credential_change", change, { force });
        res.json({ ok: true });
      } catch (error) {
        fail(res, error);
      }
    },
  );

  /**
   * @openapi
   * /credentials/{id}/change:
   *   get:
   *     summary: What changing this login would touch
   *     description: Every host of the caller that uses the credential, in which order they would be changed and which can't be. Connects to nothing.
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: kind
   *         description: What the new login is. The kind of the old one when left out.
   *         schema:
   *           type: string
   *           enum: [password, key]
   *     responses:
   *       200:
   *         description: The plan.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: Credential not found.
   *       500:
   *         description: Could not make the plan.
   */
  router.get("/:id/change", ...guards, async (req: Request, res: Response) => {
    const credentialId = Number(req.params.id);
    if (!isId(credentialId)) {
      return res.status(400).json({ error: "Invalid request" });
    }
    try {
      const { userId } = req as AuthenticatedRequest;
      const plan = await planChange(
        userId,
        credentialId,
        kindOf(req.query.kind),
      );
      if (!plan) return res.status(404).json({ error: "Credential not found" });
      res.json(plan);
    } catch (error) {
      fail(res, error);
    }
  });

  /**
   * @openapi
   * /credentials/{id}/change:
   *   post:
   *     summary: Change a password or key on hosts
   *     description: Changes the login on one host, then on the rest, as a job. A host moves to the new login only after signing in with it worked, and keeps the old one otherwise. Asks for the caller's password or second factor again, and does not work with an API key.
   *     tags:
   *       - Credentials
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
   *             required: [hostIds, kind]
   *             properties:
   *               hostIds:
   *                 type: array
   *                 items:
   *                   type: integer
   *               firstHostId:
   *                 type: integer
   *                 description: The host that goes first, alone.
   *               kind:
   *                 type: string
   *                 enum: [password, key]
   *               password:
   *                 type: string
   *               generate:
   *                 type: boolean
   *                 description: Makes a new Ed25519 key.
   *               privateKey:
   *                 type: string
   *               keyPassword:
   *                 type: string
   *               currentPassword:
   *                 type: string
   *     responses:
   *       200:
   *         description: The change, running as a job with the same id.
   *       400:
   *         description: Invalid request, or the new login can't be used.
   *       403:
   *         description: The fresh check is missing. The code says which.
   *       404:
   *         description: Credential not found.
   *       409:
   *         description: A change is open for it, or a host or the credential can't be changed. reason says why.
   *       500:
   *         description: Could not start.
   */
  router.post("/:id/change", ...guards, async (req: Request, res: Response) => {
    const { userId } = req as AuthenticatedRequest;
    const credentialId = Number(req.params.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { hostIds, firstHostId } = body;
    const kind = kindOf(body.kind);
    if (
      !isId(credentialId) ||
      !kind ||
      !Array.isArray(hostIds) ||
      hostIds.length > MAX_HOSTS ||
      !hostIds.every(isId) ||
      (firstHostId !== undefined && !isId(firstHostId))
    ) {
      return res.status(400).json({ error: "Invalid request" });
    }
    try {
      const plan = await planChange(userId, credentialId, kind);
      if (!plan) return res.status(404).json({ error: "Credential not found" });
      const next = newLoginFrom(body, plan.name);
      if (next === "password" || next === "key") {
        return res
          .status(400)
          .json(
            next === "password"
              ? { error: "This password can't be used", code: "BAD_PASSWORD" }
              : { error: "The key could not be read", code: "BAD_KEY" },
          );
      }
      if (!(await passesFreshCheck(req, res))) return;
      const change = await startChange({
        userId,
        credentialId,
        hostIds,
        firstHostId: firstHostId as number | undefined,
        next,
      });
      await audit(req, "change_credential_on_hosts", change, {
        hosts: change.hosts.length,
        kind: change.kind,
      });
      res.json(change);
    } catch (error) {
      fail(res, error);
    }
  });

  /**
   * @openapi
   * /credentials/{id}/change/look/{hostId}:
   *   post:
   *     summary: Check one host before a change
   *     description: Signs in with the login the host has and reads what a change would run into, like account locks or missing root. Nothing is changed. Limited to 300 checks a minute.
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               kind:
   *                 type: string
   *                 enum: [password, key]
   *     responses:
   *       200:
   *         description: reason is why it can't be changed, or null. warnings are things to know first.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: The caller has no such host with this credential.
   *       429:
   *         description: Too many checks.
   *       500:
   *         description: The check failed to run.
   */
  router.post(
    "/:id/change/look/:hostId",
    ...guards,
    async (req: Request, res: Response) => {
      const { userId } = req as AuthenticatedRequest;
      const credentialId = Number(req.params.id);
      const hostId = Number(req.params.hostId);
      const kind = kindOf((req.body as { kind?: unknown })?.kind);
      if (!isId(credentialId) || !isId(hostId) || !kind) {
        return res.status(400).json({ error: "Invalid request" });
      }
      const retryAfter = hit(`credential-look:${userId}`, LOOK_LIMIT);
      if (retryAfter) {
        res.setHeader("Retry-After", String(retryAfter));
        return res.status(429).json({
          error: "Too many requests. Try again later.",
          code: "RATE_LIMITED",
          retryAfter,
        });
      }
      try {
        const look = await lookAtHost(userId, credentialId, hostId, kind);
        if (!look) return res.status(404).json({ error: "Host not found" });
        res.json(look);
      } catch (error) {
        fail(res, error);
      }
    },
  );
}
