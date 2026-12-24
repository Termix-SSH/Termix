import type { Request, Response, Router } from "express";
import {
  STACK_NAME_RE as NAME_RE,
  shellQuote,
} from "../../../hosts/scripts/index.js";
import { getErrorMessage } from "../../../utils/error-message.js";
import type { FeatureLogger } from "../../shared/logger.js";
import { asDockerJob } from "../jobs.js";
import type { DockerSession, DockerSessions } from "../sessions.js";
import { runCommand } from "../stack-io.js";
import { gitAuthFor } from "./credential.js";
import { GIT_DIR, GitError, type LocalMode } from "./host-git.js";
import { parseCredentialId, type GitService } from "./service.js";
import type { GitStack } from "./store.js";
import {
  GitInputError,
  parseBranch,
  parseComposePath,
  parseRepoUrl,
} from "./urls.js";

/** How long before the optional update check looks again. */
const CHECK_EVERY_MS = 10 * 60_000;

export function updateAvailable(stack: GitStack): boolean {
  return !!stack.remoteCommit && stack.remoteCommit !== stack.commitId;
}

export function checkDue(stack: GitStack, now = Date.now()): boolean {
  if (!stack.checkUpdates) return false;
  const last = stack.checkedAt ? Date.parse(stack.checkedAt) : 0;
  return now - last > CHECK_EVERY_MS;
}

/** What the page shows about a stack's repository. */
export function gitSummary(stack: GitStack) {
  return {
    url: stack.url,
    branch: stack.branch,
    composePath: stack.composePath,
    credentialId: stack.credentialId,
    mode: stack.mode,
    commit: stack.commitId,
    remoteCommit: stack.remoteCommit,
    checkedAt: stack.checkedAt,
    checkUpdates: stack.checkUpdates,
    updateAvailable: updateAvailable(stack),
  };
}

/** Removes a stack's copy of the repository when its folder goes. */
export async function removeGitDir(
  session: DockerSession,
  root: string,
  name: string,
) {
  await runCommand(
    session,
    `rm -rf -- ${shellQuote(`${root}/${GIT_DIR}/${name}`)}`,
  );
}

export interface GitRouteDeps {
  git: GitService;
  sessions: DockerSessions;
  log: FeatureLogger;
  stackSession: (
    req: Request,
    res: Response,
    forChange?: boolean,
  ) => Promise<{ session: DockerSession; root: string } | null>;
  /** Keeps the files as they are now in the stack's history. */
  keepFiles: (
    session: DockerSession,
    root: string,
    name: string,
    how: "created" | "before" | "after",
  ) => Promise<void>;
  fail: (
    res: Response,
    message: string,
    error: unknown,
    meta?: Record<string, unknown>,
  ) => void;
}

export function registerGitRoutes(
  router: Router,
  { git, sessions, log, stackSession, keepFiles, fail }: GitRouteDeps,
) {
  const answer = (
    res: Response,
    message: string,
    error: unknown,
    meta: Record<string, unknown> = {},
  ) => {
    if (error instanceof GitError || error instanceof GitInputError) {
      log.warn(message, { ...meta, error: error.message });
      return res.status(error.status).json({
        error: error.message,
        ...(error instanceof GitError ? { code: error.code } : {}),
      });
    }
    fail(res, message, error, meta);
  };

  /** The session and record of a Git stack, or an answered request. */
  const gitStack = async (req: Request, res: Response, forChange: boolean) => {
    const found = await stackSession(req, res, forChange);
    if (!found) return null;
    const name = String(req.params.stackName);
    const stack = await git.store.get(found.session.hostId, name);
    if (!stack) {
      res.status(404).json({ error: "This stack is not from Git" });
      return null;
    }
    return { ...found, stack, name };
  };

  const asJob = <T>(
    session: DockerSession,
    title: "clone" | "gitPull",
    name: string,
    work: () => Promise<T>,
  ) =>
    sessions.run(session, () =>
      asDockerJob(
        session,
        "docker-stack",
        { key: `jobs.title.stack.${title}`, params: { name } },
        work,
      ),
    );

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/git:
   *   post:
   *     summary: Create a stack from a Git repository
   *     description: Clones a branch into the stacks folder with depth 1, with git on the host or else over https through Termix. Hooks, links and submodules are off. It does not deploy.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - name
   *               - url
   *             properties:
   *               name:
   *                 type: string
   *               url:
   *                 type: string
   *                 description: An https or ssh URL, with no password in it.
   *               branch:
   *                 type: string
   *               composePath:
   *                 type: string
   *               credentialId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Cloned.
   *       400:
   *         description: Invalid name, URL, branch or compose path.
   *       403:
   *         description: Stack management is off or the credential can't be used.
   *       409:
   *         description: A stack with this name exists.
   *       422:
   *         description: The host or repository answered with an error.
   *       500:
   *         description: Failed to create the stack.
   */
  router.post("/stacks/:sessionId/git", async (req, res) => {
    const found = await stackSession(req, res, true);
    if (!found) return;
    const { session, root } = found;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body.name === "string" ? body.name : "";
    if (!NAME_RE.test(name)) {
      return res.status(400).json({ error: "Invalid stack name" });
    }
    try {
      // A mistyped field answers at once and leaves no failed job behind.
      parseRepoUrl(body.url);
      parseBranch(body.branch);
      parseComposePath(body.composePath);
      parseCredentialId(body.credentialId);
      const result = await asJob(session, "clone", name, async () => {
        const made = await git.create(session, root, {
          name,
          url: body.url,
          branch: body.branch,
          composePath: body.composePath,
          credentialId: body.credentialId,
        });
        await keepFiles(session, root, name, "created");
        return made;
      });
      log.info("Docker stack created from Git", {
        hostId: session.hostId,
        name,
        mode: result.mode,
      });
      res.json({ success: true, name, ...result });
    } catch (error) {
      answer(res, "Failed to create the stack", error, { name });
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/git-check:
   *   post:
   *     summary: Check Git stacks for updates
   *     description: Reads the newest commit of each Git stack that has update checks on and was not checked lately. Nothing is pulled or deployed.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The names of the stacks with an update available.
   *       403:
   *         description: Stack management is off.
   *       500:
   *         description: Failed to check.
   */
  router.post("/stacks/:sessionId/git-check", async (req, res) => {
    const found = await stackSession(req, res);
    if (!found) return;
    const { session } = found;
    try {
      const stacks = await git.store.list(session.hostId);
      const updates: string[] = [];
      await sessions.run(session, async () => {
        for (const stack of stacks) {
          let commit = stack.remoteCommit;
          if (checkDue(stack)) {
            try {
              commit = await git.checkRemote(session, stack);
            } catch (error) {
              log.warn("Could not check a Git stack for updates", {
                hostId: session.hostId,
                name: stack.stack,
                error: getErrorMessage(error),
              });
            }
          }
          if (commit && commit !== stack.commitId) updates.push(stack.stack);
        }
      });
      res.json({ updates });
    } catch (error) {
      answer(res, "Failed to check for updates", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/git:
   *   get:
   *     summary: Get a Git stack's repository
   *     description: The repository, commit and files edited on the host.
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
   *         description: The repository and local edits.
   *       403:
   *         description: Stack management is off.
   *       404:
   *         description: Not a Git stack.
   *       422:
   *         description: The host answered with an error.
   *       500:
   *         description: Failed to load.
   */
  router.get("/stacks/:sessionId/:stackName/git", async (req, res) => {
    const found = await gitStack(req, res, false);
    if (!found) return;
    const { session, root, stack, name } = found;
    try {
      const localEdits = await sessions.run(session, () =>
        git.localEdits(session, root, stack),
      );
      res.json({ ...gitSummary(stack), localEdits });
    } catch (error) {
      answer(res, "Failed to load the repository", error, { name });
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/git:
   *   patch:
   *     summary: Change a Git stack's settings
   *     description: The branch, the credential or whether to check for updates. To use another URL, make a new stack.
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               branch:
   *                 type: string
   *               credentialId:
   *                 type: integer
   *                 nullable: true
   *               checkUpdates:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: Invalid branch or credential.
   *       403:
   *         description: Stack management is off or the credential can't be used.
   *       404:
   *         description: Not a Git stack.
   *       500:
   *         description: Failed to save.
   */
  router.patch("/stacks/:sessionId/:stackName/git", async (req, res) => {
    const found = await gitStack(req, res, true);
    if (!found) return;
    const { session, stack, name } = found;
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      const change: Parameters<GitService["store"]["update"]>[2] = {};
      if ("branch" in body) {
        const branch = parseBranch(body.branch);
        if (!branch) throw new GitInputError("Enter a branch name");
        if (branch !== stack.branch) {
          change.branch = branch;
          change.remoteCommit = null;
          change.checkedAt = null;
        }
      }
      if ("credentialId" in body) {
        const credentialId = parseCredentialId(body.credentialId);
        await gitAuthFor(credentialId, session.userId, parseRepoUrl(stack.url));
        change.credentialId = credentialId;
      }
      if (typeof body.checkUpdates === "boolean") {
        change.checkUpdates = body.checkUpdates;
      }
      if (Object.keys(change).length > 0) {
        await git.store.update(session.hostId, name, change);
      }
      res.json({ success: true });
    } catch (error) {
      answer(res, "Failed to save the settings", error, { name });
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/git/check:
   *   post:
   *     summary: See what a pull would change
   *     description: Fetches the branch and returns the new commits, changed files, both compose files and files edited on the host.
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
   *         description: What a pull would change.
   *       403:
   *         description: Stack management is off or the credential can't be used.
   *       404:
   *         description: Not a Git stack.
   *       422:
   *         description: The host or repository answered with an error.
   *       500:
   *         description: Failed to check.
   */
  router.post("/stacks/:sessionId/:stackName/git/check", async (req, res) => {
    const found = await gitStack(req, res, true);
    if (!found) return;
    const { session, root, stack, name } = found;
    try {
      const preview = await sessions.run(session, () =>
        git.preview(session, root, stack),
      );
      res.json(preview);
    } catch (error) {
      answer(res, "Failed to check for changes", error, { name });
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/git/pull:
   *   post:
   *     summary: Pull the changes that were shown
   *     description: Moves the stack's files to the commit from the last check. Edited files block it unless they are kept or thrown away. It does not deploy.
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - target
   *             properties:
   *               target:
   *                 type: string
   *               local:
   *                 type: string
   *                 enum: [block, keep, discard]
   *     responses:
   *       200:
   *         description: Pulled.
   *       400:
   *         description: Check for changes first.
   *       403:
   *         description: Stack management is off.
   *       404:
   *         description: Not a Git stack.
   *       409:
   *         description: The repository moved or files were edited on the host.
   *       422:
   *         description: The host or repository answered with an error.
   *       500:
   *         description: Failed to pull.
   */
  router.post("/stacks/:sessionId/:stackName/git/pull", async (req, res) => {
    const found = await gitStack(req, res, true);
    if (!found) return;
    const { session, root, stack, name } = found;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const target = typeof body.target === "string" ? body.target : "";
    const local: LocalMode =
      body.local === "keep" || body.local === "discard" ? body.local : "block";
    try {
      await asJob(session, "gitPull", name, async () => {
        await keepFiles(session, root, name, "before");
        await git.pull(session, root, stack, target, local);
        await keepFiles(session, root, name, "after");
      });
      log.info("Docker stack pulled from Git", {
        hostId: session.hostId,
        name,
        commit: target,
        local,
      });
      res.json({ success: true });
    } catch (error) {
      answer(res, "Failed to pull the changes", error, { name });
    }
  });
}
