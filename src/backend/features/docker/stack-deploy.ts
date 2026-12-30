import type { Request, Response, Router } from "express";
import { asDockerJob } from "./jobs.js";
import {
  STACK_ACTIONS,
  STACK_NAME_RE as NAME_RE,
  STACK_SERVICE_ACTIONS as SERVICE_ACTIONS,
  STACK_SERVICE_RE as SERVICE_RE,
  composeArgsFor,
  shellQuote,
  type StackAction,
} from "../../hosts/scripts/index.js";
import {
  ENV_MODE,
  MAX_FILE_BYTES,
  getSftp,
  runCommand,
  sftpWrite,
} from "./stack-io.js";
import { removeGitDir } from "./git/routes.js";
import { allSavedLogins, runWithLogins } from "./logins.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { DockerSession } from "./sessions.js";
import { str, type StackScope } from "./stack-scope.js";
import type { StackVersions } from "./stack-versions.js";
import { SELF_REFUSAL, ownService } from "./self.js";

/** What takes containers away for longer than a restart. */
const REPLACES = new Set<StackAction>([
  "deploy",
  "redeploy",
  "down",
  "destroy",
]);

interface ActionRequest {
  session: DockerSession;
  root: string;
  name: string;
  action: StackAction;
  service: string | undefined;
  removeVolumes: boolean;
  removeFiles: boolean;
}

/** Removes a destroyed stack's folder, history and Git clone. */
async function removeFolder(
  { history, git, layoutOf, bestEffort }: StackScope,
  { session, root, name }: ActionRequest,
) {
  const layout = await layoutOf(session, root, name);
  await runCommand(session, `rm -rf -- ${shellQuote(`${root}/${name}`)}`);
  await bestEffort(session, name, async () => {
    await history.forget(session.hostId, name);
    if (layout.git) {
      await removeGitDir(session, root, name);
      await git.store.remove(session.hostId, name);
    }
  });
}

/** Runs one action's compose commands and returns what they printed. */
async function runAction(scope: StackScope, request: ActionRequest) {
  const { ctx, log, layoutOf, isManaged, stackCommand } = scope;
  const { session, root, name, action, service } = request;
  if (REPLACES.has(action)) {
    const mine = await ownService(session);
    if (mine?.project === name && (!service || service === mine.service)) {
      throw new Error(SELF_REFUSAL);
    }
  }
  const layout = await layoutOf(session, root, name);
  const managed = await isManaged(session, layout);
  log.info("Docker stack operation", {
    hostId: session.hostId,
    name,
    action,
    service,
  });
  // Only these pull, so only these need the saved registry logins.
  const logins = ["deploy", "redeploy", "pull"].includes(action)
    ? await allSavedLogins(ctx, session.userId, session.hostId)
    : [];
  let out = "";
  for (const args of composeArgsFor(action, service, {
    removeVolumes: request.removeVolumes,
  })) {
    const result = await runWithLogins(session, logins, (env) =>
      stackCommand(session, layout, name, managed, args, env),
    );
    out += result.output;
    if (result.code !== 0) {
      throw Object.assign(new Error("Action failed"), { output: out });
    }
  }
  if (action === "destroy" && managed && request.removeFiles) {
    await removeFolder(scope, request);
  }
  return out;
}

/** Creating, saving, checking and running stacks. */
export function registerStackDeployRoutes(
  router: Router,
  scope: StackScope,
  { writeStackFile }: StackVersions,
) {
  const {
    sessions,
    log,
    history,
    git,
    layoutOf,
    stackSession,
    compose,
    fail,
    bestEffort,
  } = scope;

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}:
   *   post:
   *     summary: Create a stack
   *     description: Makes a folder in the stacks folder with a compose file and an optional env file.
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
   *               - compose
   *             properties:
   *               name:
   *                 type: string
   *               compose:
   *                 type: string
   *               env:
   *                 type: string
   *     responses:
   *       200:
   *         description: Stack created.
   *       400:
   *         description: Invalid name or content.
   *       403:
   *         description: Stack management is off.
   *       409:
   *         description: A stack with this name exists.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to create the stack.
   */
  router.post("/stacks/:sessionId", async (req, res) => {
    const found = await stackSession(req, res, true);
    if (!found) return;
    const { session, root } = found;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = str(body.name);
    const composeText = str(body.compose);
    const envText = str(body.env);
    if (!NAME_RE.test(name)) {
      return res.status(400).json({ error: "Invalid stack name" });
    }
    if (!composeText.trim() || composeText.length > MAX_FILE_BYTES) {
      return res
        .status(400)
        .json({ error: "Compose file is empty or too big" });
    }
    const dir = `${root}/${name}`;
    try {
      await sessions.run(session, async () => {
        const made = await runCommand(
          session,
          `mkdir -p ${shellQuote(root)} && mkdir ${shellQuote(dir)} 2>&1`,
        );
        if (made.code !== 0) {
          throw Object.assign(new Error("A stack with this name exists"), {
            status: 409,
          });
        }
        const sftp = await getSftp(session.client);
        try {
          await sftpWrite(sftp, `${dir}/compose.yaml`, composeText);
          if (envText) {
            await sftpWrite(sftp, `${dir}/.env`, envText, ENV_MODE);
          }
        } finally {
          sftp.end();
        }
        await bestEffort(session, name, async () => {
          // A folder of the same name may have been removed outside Termix.
          await history.forget(session.hostId, name);
          await git.store.remove(session.hostId, name);
          const entry = { hostId: session.hostId, stack: name };
          await history.record(
            { ...entry, kind: "compose", content: composeText },
            "create",
            session.userId,
          );
          if (envText) {
            await history.record(
              { ...entry, kind: "env", content: envText },
              "create",
              session.userId,
            );
          }
        });
      });
      log.info("Docker stack created", { hostId: session.hostId, name });
      res.json({ success: true, name });
    } catch (error) {
      if ((error as { status?: number }).status === 409) {
        return res.status(409).json({ error: getErrorMessage(error) });
      }
      fail(res, "Failed to create the stack", error, { name });
    }
  });

  const saveFile =
    (kind: "compose" | "env") => async (req: Request, res: Response) => {
      const found = await stackSession(req, res, true);
      if (!found) return;
      const { session, root } = found;
      const name = String(req.params.stackName);
      const content = str((req.body as Record<string, unknown>)?.content);
      if (content.length > MAX_FILE_BYTES) {
        return res.status(400).json({ error: "File is too big" });
      }
      if (kind === "compose" && !content.trim()) {
        return res.status(400).json({ error: "Compose file is empty" });
      }
      try {
        await sessions.run(session, () =>
          writeStackFile(session, root, name, kind, content, "save"),
        );
        log.info("Docker stack file saved", {
          hostId: session.hostId,
          name,
          kind,
        });
        res.json({ success: true });
      } catch (error) {
        if ((error as { status?: number }).status === 404) {
          return res.status(404).json({ error: "Stack not found" });
        }
        fail(res, "Failed to save the file", error, { name, kind });
      }
    };

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/compose:
   *   put:
   *     summary: Save the compose file
   *     description: Replaces the compose file of a stack in the stacks folder.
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
   *               - content
   *             properties:
   *               content:
   *                 type: string
   *     responses:
   *       200:
   *         description: Saved.
   *       403:
   *         description: Stack management is off.
   *       404:
   *         description: Stack not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to save.
   */
  router.put("/stacks/:sessionId/:stackName/compose", saveFile("compose"));

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/env:
   *   put:
   *     summary: Save the env file
   *     description: Replaces the .env file of a stack in the stacks folder.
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
   *               - content
   *             properties:
   *               content:
   *                 type: string
   *     responses:
   *       200:
   *         description: Saved.
   *       403:
   *         description: Stack management is off.
   *       404:
   *         description: Stack not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to save.
   */
  router.put("/stacks/:sessionId/:stackName/env", saveFile("env"));

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/validate:
   *   post:
   *     summary: Check a compose file
   *     description: Runs compose config on the given text and returns any errors.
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
   *               - compose
   *             properties:
   *               compose:
   *                 type: string
   *               name:
   *                 type: string
   *     responses:
   *       200:
   *         description: Whether the file is valid, with the output.
   *       400:
   *         description: The file is too big.
   *       403:
   *         description: Stack management is off.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to check the file.
   */
  router.post("/stacks/:sessionId/validate", async (req, res) => {
    const found = await stackSession(req, res, true);
    if (!found) return;
    const { session, root } = found;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const composeText = str(body.compose);
    const name = str(body.name);
    if (composeText.length > MAX_FILE_BYTES) {
      return res.status(400).json({ error: "File is too big" });
    }
    try {
      const dir = NAME_RE.test(name)
        ? (await layoutOf(session, root, name)).dir
        : "/tmp";
      const result = await sessions.run(session, () =>
        runCommand(
          session,
          `${compose(session, `--project-directory ${shellQuote(dir)} -f - config -q`)} 2>&1`,
          composeText,
        ),
      );
      res.json({ valid: result.code === 0, output: result.output.trim() });
    } catch (error) {
      fail(res, "Failed to check the file", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/action:
   *   post:
   *     summary: Run a stack action
   *     description: Deploy, redeploy, pull, start, stop, restart, pause, unpause, down or destroy a stack, or run most of them on one service.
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
   *               - action
   *             properties:
   *               action:
   *                 type: string
   *               service:
   *                 type: string
   *               removeVolumes:
   *                 type: boolean
   *               removeFiles:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: The action ran, with its output.
   *       400:
   *         description: Invalid action or service.
   *       403:
   *         description: Stack management is off.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: The action failed.
   */
  router.post("/stacks/:sessionId/:stackName/action", async (req, res) => {
    const found = await stackSession(req, res, true);
    if (!found) return;
    const { session, root } = found;
    const name = String(req.params.stackName);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = str(body.action) as StackAction;
    const service = str(body.service) || undefined;
    if (!STACK_ACTIONS.includes(action)) {
      return res.status(400).json({ error: "Invalid action" });
    }
    if (
      service &&
      (!SERVICE_RE.test(service) || !SERVICE_ACTIONS.includes(action))
    ) {
      return res.status(400).json({ error: "Invalid service action" });
    }
    try {
      const output = await sessions.run(session, () =>
        asDockerJob(
          session,
          "docker-stack",
          { key: `jobs.title.stack.${action}`, params: { name } },
          () =>
            runAction(scope, {
              session,
              root,
              name,
              action,
              service,
              removeVolumes: body.removeVolumes === true,
              removeFiles: body.removeFiles === true,
            }),
        ),
      );
      res.json({ success: true, output });
    } catch (error) {
      const output = (error as { output?: string }).output;
      if (output !== undefined) {
        log.warn("Docker stack action failed", { name, action });
        return res
          .status(422)
          .json({ error: output.trim() || "Action failed", output });
      }
      fail(res, "Stack action failed", error, { name, action });
    }
  });
}
