// The history of a stack's files. Compose versions show to anyone who can see
// the stack; env versions hold secrets and need edit access to the host.
import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import type { DockerSession, DockerSessions } from "./sessions.js";
import type { FileHistory, VersionKind, VersionOrigin } from "./history.js";
import { findStackCompose, type StackLayout } from "./layout.js";
import { getSftp, sftpRead } from "./stack-io.js";

interface Deps {
  ctx: FeatureContext;
  sessions: DockerSessions;
  history: FileHistory;
  stackSession: (
    req: Request,
    res: Response,
    forChange?: boolean,
  ) => Promise<{ session: DockerSession; root: string } | null>;
  noteHostFiles: (
    session: DockerSession,
    name: string,
    compose: string | null,
    env: string | null,
  ) => Promise<void>;
  writeStackFile: (
    session: DockerSession,
    root: string,
    name: string,
    kind: VersionKind,
    content: string,
    origin: VersionOrigin,
  ) => Promise<void>;
  layoutOf: (
    session: DockerSession,
    root: string,
    name: string,
  ) => Promise<StackLayout>;
  fail: (res: Response, message: string, error: unknown) => void;
}

export function registerHistoryRoutes(
  router: Router,
  {
    ctx,
    sessions,
    history,
    stackSession,
    noteHostFiles,
    writeStackFile,
    layoutOf,
    fail,
  }: Deps,
) {
  const canEdit = async (session: DockerSession) =>
    (await ctx.hosts.checkAccess(session.hostId, "edit")).hasAccess;

  /** The compose and env files on the host now. */
  const currentFiles = async (
    session: DockerSession,
    root: string,
    name: string,
  ) => {
    const layout = await layoutOf(session, root, name);
    const sftp = await getSftp(session.client);
    try {
      const found = await findStackCompose(sftp, layout);
      if (!found) return null;
      const env = await sftpRead(sftp, `${layout.dir}/.env`);
      return { compose: found.content, env };
    } finally {
      sftp.end();
    }
  };

  /**
   * The version a request names. Answers 404, or 403 for an env version
   * without edit access, and returns null then.
   */
  const versionOf = async (
    req: Request,
    res: Response,
    session: DockerSession,
  ) => {
    const id = Number(req.params.versionId);
    const version =
      Number.isInteger(id) && id > 0
        ? await history.get(session.hostId, String(req.params.stackName), id)
        : null;
    if (!version) {
      res.status(404).json({ error: "Version not found" });
      return null;
    }
    if (version.kind === "env" && !(await canEdit(session))) {
      res.status(403).json({ error: "You need edit access to this host" });
      return null;
    }
    return { id, ...version };
  };

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/history:
   *   get:
   *     summary: List earlier versions of a stack's files
   *     description: Newest first. A change made on the host since the last save is kept first. Env versions are only listed with edit access to the host.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: stackName
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The versions, and whether the caller can restore one.
   *       403:
   *         description: Stack management is off.
   *       404:
   *         description: Stack not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to load the history.
   */
  router.get("/stacks/:sessionId/:stackName/history", async (req, res) => {
    const found = await stackSession(req, res);
    if (!found) return;
    const { session, root } = found;
    const name = String(req.params.stackName);
    try {
      const files = await sessions.run(session, () =>
        currentFiles(session, root, name),
      );
      if (!files) return res.status(404).json({ error: "Stack not found" });
      await noteHostFiles(session, name, files.compose, files.env);
      const editor = await canEdit(session);
      const versions = await history.list(session.hostId, name);
      res.json({
        canEdit: editor,
        versions: versions.filter(
          (version) => editor || version.kind === "compose",
        ),
      });
    } catch (error) {
      fail(res, "Failed to load the history", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/history/{versionId}:
   *   get:
   *     summary: Get an earlier version of a stack file
   *     description: The version's content and the file on the host now, to compare.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: stackName
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: versionId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The version.
   *       403:
   *         description: Stack management is off, or an env version without edit access.
   *       404:
   *         description: Version not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to load the version.
   */
  router.get(
    "/stacks/:sessionId/:stackName/history/:versionId",
    async (req, res) => {
      const found = await stackSession(req, res);
      if (!found) return;
      const { session, root } = found;
      try {
        const version = await versionOf(req, res, session);
        if (!version) return;
        const files = await sessions.run(session, () =>
          currentFiles(session, root, String(req.params.stackName)),
        );
        res.json({
          ...version,
          current:
            (version.kind === "compose" ? files?.compose : files?.env) ?? "",
        });
      } catch (error) {
        fail(res, "Failed to load the version", error);
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/history/{versionId}/restore:
   *   post:
   *     summary: Restore an earlier version
   *     description: Writes the version back to the stack folder. Nothing is redeployed.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: stackName
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: versionId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Restored.
   *       403:
   *         description: Stack management is off or no edit access.
   *       404:
   *         description: Stack or version not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to restore.
   */
  router.post(
    "/stacks/:sessionId/:stackName/history/:versionId/restore",
    async (req, res) => {
      const found = await stackSession(req, res, true);
      if (!found) return;
      const { session, root } = found;
      try {
        const version = await versionOf(req, res, session);
        if (!version) return;
        await sessions.run(session, () =>
          writeStackFile(
            session,
            root,
            String(req.params.stackName),
            version.kind,
            version.content,
            "restore",
          ),
        );
        res.json({ success: true, kind: version.kind });
      } catch (error) {
        if ((error as { status?: number }).status === 404) {
          return res.status(404).json({ error: "Stack not found" });
        }
        fail(res, "Failed to restore the file", error);
      }
    },
  );
}
