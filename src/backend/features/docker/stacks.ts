import type { Request, Response, Router } from "express";
import { asDockerJob } from "./jobs.js";
import {
  STACK_ACTIONS,
  STACK_NAME_RE as NAME_RE,
  STACK_SERVICE_ACTIONS as SERVICE_ACTIONS,
  STACK_SERVICE_RE as SERVICE_RE,
  composeArgsFor,
  parseJsonLines,
  parseServices,
  parseStackStatus,
  shellQuote,
  stackStateFromServices,
  type StackAction,
  type StackSummary,
} from "../../hosts/scripts/index.js";
import { containerCommand } from "./docker-cli.js";
import {
  MAX_FILE_BYTES,
  getSftp,
  runCommand,
  sftpDirs,
  sftpRead,
  sftpWrite,
} from "./stack-io.js";
import {
  createFileHistory,
  type VersionKind,
  type VersionOrigin,
} from "./history.js";
import { registerHistoryRoutes } from "./history-routes.js";
import { findStackCompose, stackLayout, type StackLayout } from "./layout.js";
import { createGitService } from "./git/service.js";
import {
  checkDue,
  gitSummary,
  registerGitRoutes,
  removeGitDir,
  updateAvailable,
} from "./git/routes.js";
import { readStacksHostSettings } from "./host-settings.js";
import { sendFailure } from "../shared/responses.js";
import { allSavedLogins, runWithLogins } from "./logins.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { DockerSession, DockerSessions } from "./sessions.js";
import type { FeatureContext } from "../types.js";

export {
  composeArgsFor,
  parseJsonLines,
  parseServices,
  parseStackStatus,
  shellQuote,
  stackStateFromServices,
};

type ListedStack = StackSummary & {
  git?: { updateAvailable: boolean; checkDue: boolean };
};

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

interface Deps {
  ctx: FeatureContext;
  sessions: DockerSessions;
  log: FeatureLogger;
  sessionOf: (req: Request, res: Response) => DockerSession | null;
  canChange: (session: DockerSession, res: Response) => Promise<boolean>;
}

export function registerStacks(
  router: Router,
  { ctx, sessions, log, sessionOf, canChange }: Deps,
) {
  const history = createFileHistory(ctx);
  const git = createGitService(ctx);

  const layoutOf = async (
    session: DockerSession,
    root: string,
    name: string,
  ): Promise<StackLayout> =>
    stackLayout(root, name, await git.store.get(session.hostId, name));

  const adminEnabled = async () =>
    (await ctx.settings.get<boolean>("stacksEnabled")) === true;

  router.param("stackName", (_req, res, next, value) => {
    if (!NAME_RE.test(value)) {
      res.status(400).json({ error: "Invalid stack name" });
      return;
    }
    next();
  });

  /**
   * @openapi
   * /plugin-api/docker/stacks-status:
   *   get:
   *     summary: Whether stack management is on
   *     description: The admin switch for stack management. A host also has to turn it on.
   *     tags:
   *       - Docker
   *     responses:
   *       200:
   *         description: The admin switch.
   */
  router.get("/stacks-status", async (_req, res) => {
    res.json({ enabled: await adminEnabled() });
  });

  /** The caller's session when stacks are on for the admin and the host. */
  const stackSession = async (
    req: Request,
    res: Response,
    forChange = false,
  ): Promise<{ session: DockerSession; root: string } | null> => {
    if (!(await adminEnabled())) {
      res.status(403).json({
        error: "Stack management is turned off",
        code: "STACKS_DISABLED",
      });
      return null;
    }
    const session = sessionOf(req, res);
    if (!session) return null;
    if (forChange && !(await canChange(session, res))) return null;
    const host = await readStacksHostSettings(ctx, session.hostId);
    if (!host.enabled) {
      res.status(403).json({
        error: "Stack management is turned off for this host",
        code: "STACKS_DISABLED",
      });
      return null;
    }
    if (session.isWindows) {
      res.status(400).json({
        error: "Stack management needs a Linux or macOS host",
        code: "STACKS_UNSUPPORTED",
      });
      return null;
    }
    return { session, root: host.root };
  };

  const compose = (session: DockerSession, args: string, env = "") =>
    containerCommand(session.cli, `compose ${args}`, false, env);

  const fail = (
    res: Response,
    message: string,
    error: unknown,
    meta: Record<string, unknown> = {},
  ) => {
    log.error(message, error, meta);
    sendFailure(res, error, message);
  };

  /** Runs compose inside a managed stack folder, or by project name. */
  const stackCommand = (
    session: DockerSession,
    layout: StackLayout,
    name: string,
    managed: boolean,
    args: string,
    env = "",
  ) => {
    const file = managed && layout.file ? `-f ${shellQuote(layout.file)} ` : "";
    const run = `${compose(session, `-p ${name} ${file}${args}`, env)} 2>&1`;
    return managed ? `cd ${shellQuote(layout.dir)} && ${run}` : run;
  };

  /** Whether a stack folder with a compose file exists. */
  const isManaged = async (session: DockerSession, layout: StackLayout) => {
    const sftp = await getSftp(session.client);
    try {
      return (await findStackCompose(sftp, layout)) !== null;
    } finally {
      sftp.end();
    }
  };

  /** History is extra; failing to keep it never fails what already happened. */
  const bestEffort = async (
    session: DockerSession,
    name: string,
    keep: () => Promise<void>,
  ) => {
    try {
      await keep();
    } catch (error) {
      log.warn("Could not keep a stack file version", {
        hostId: session.hostId,
        name,
        error: getErrorMessage(error),
      });
    }
  };

  /**
   * Writes a stack's compose or env file and keeps both what was there and
   * what replaced it.
   */
  const writeStackFile = async (
    session: DockerSession,
    root: string,
    name: string,
    kind: VersionKind,
    content: string,
    origin: VersionOrigin,
  ) => {
    const layout = await layoutOf(session, root, name);
    const sftp = await getSftp(session.client);
    try {
      const { dir } = layout;
      const existing = await findStackCompose(sftp, layout);
      if (!existing) {
        throw Object.assign(new Error("Stack not found"), { status: 404 });
      }
      const target =
        kind === "compose" ? `${dir}/${existing.file}` : `${dir}/.env`;
      const before =
        kind === "compose" ? existing.content : await sftpRead(sftp, target);
      const entry = { hostId: session.hostId, stack: name, kind };
      if (before !== null) {
        await history.record({ ...entry, content: before }, "host");
      }
      await sftpWrite(sftp, target, content);
      await bestEffort(session, name, () =>
        history.record({ ...entry, content }, origin, session.userId),
      );
    } finally {
      sftp.end();
    }
  };

  /** Keeps a change made on the host; loading a stack never fails over it. */
  const noteHostFiles = (
    session: DockerSession,
    name: string,
    compose: string | null,
    env: string | null,
  ) =>
    bestEffort(session, name, async () => {
      const entry = { hostId: session.hostId, stack: name };
      if (compose !== null) {
        await history.noteHost({
          ...entry,
          kind: "compose",
          content: compose,
        });
      }
      if (env !== null) {
        await history.noteHost({ ...entry, kind: "env", content: env });
      }
    });

  /** Keeps a Git stack's files around a clone or pull. */
  const keepFiles = (
    session: DockerSession,
    root: string,
    name: string,
    how: "created" | "before" | "after",
  ) =>
    bestEffort(session, name, async () => {
      if (how === "created") await history.forget(session.hostId, name);
      const layout = await layoutOf(session, root, name);
      const sftp = await getSftp(session.client);
      let compose: string | null;
      let env: string | null;
      try {
        compose = (await findStackCompose(sftp, layout))?.content ?? null;
        env = await sftpRead(sftp, `${layout.dir}/.env`);
      } finally {
        sftp.end();
      }
      const origin = how === "before" ? "host" : "git";
      const savedBy = how === "before" ? null : session.userId;
      for (const [kind, content] of [
        ["compose", compose],
        ["env", env],
      ] as const) {
        if (content === null) continue;
        await history.record(
          { hostId: session.hostId, stack: name, kind, content },
          origin,
          savedBy,
        );
      }
    });

  const loadProjects = async (session: DockerSession) => {
    const result = await runCommand(
      session,
      compose(session, "ls -a --format json") + " 2>&1",
    );
    if (result.code !== 0) {
      throw new Error(result.output.trim() || "Compose is not available");
    }
    return parseJsonLines(result.output);
  };

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}:
   *   get:
   *     summary: List stacks
   *     description: Stacks in the host's stacks folder plus any other compose project that exists on the host.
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
   *         description: The stacks.
   *       400:
   *         description: Session not found or the host is not supported.
   *       403:
   *         description: Stack management is off.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to list stacks.
   */
  router.get("/stacks/:sessionId", async (req, res) => {
    const found = await stackSession(req, res);
    if (!found) return;
    const { session, root } = found;
    try {
      const stacks = await sessions.run(session, async () => {
        const projects = await loadProjects(session);
        const records = new Map(
          (await git.store.list(session.hostId)).map((r) => [r.stack, r]),
        );
        const sftp = await getSftp(session.client);
        const byName = new Map<string, ListedStack>();
        try {
          for (const dir of await sftpDirs(sftp, root)) {
            if (!NAME_RE.test(dir)) continue;
            const record = records.get(dir) ?? null;
            const composeFile = await findStackCompose(
              sftp,
              stackLayout(root, dir, record),
            );
            if (!composeFile) continue;
            byName.set(dir, {
              name: dir,
              managed: true,
              state: "not-deployed",
              running: 0,
              total: 0,
              composeFile: record?.composePath ?? composeFile.file,
              ...(record
                ? {
                    git: {
                      updateAvailable: updateAvailable(record),
                      checkDue: checkDue(record),
                    },
                  }
                : {}),
            });
          }
        } finally {
          sftp.end();
        }
        for (const project of projects) {
          const name = str(project.Name);
          if (!NAME_RE.test(name)) continue;
          const status = parseStackStatus(str(project.Status));
          const existing = byName.get(name);
          if (existing) Object.assign(existing, status);
          else
            byName.set(name, {
              name,
              managed: false,
              ...status,
              composeFile: str(project.ConfigFiles).split(",")[0] || null,
            });
        }
        return [...byName.values()].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      });
      res.json({ root, stacks });
    } catch (error) {
      fail(res, "Failed to list stacks", error, { hostId: session.hostId });
    }
  });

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
          if (envText) await sftpWrite(sftp, `${dir}/.env`, envText);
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

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}:
   *   get:
   *     summary: Get a stack
   *     description: The compose file, env file and services of a stack.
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
   *         description: The stack.
   *       403:
   *         description: Stack management is off.
   *       404:
   *         description: Stack not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to load the stack.
   */
  router.get("/stacks/:sessionId/:stackName", async (req, res) => {
    const found = await stackSession(req, res);
    if (!found) return;
    const { session, root } = found;
    const name = String(req.params.stackName);
    try {
      const layout = await layoutOf(session, root, name);
      const data = await sessions.run(session, async () => {
        const sftp = await getSftp(session.client);
        let files: { file: string; content: string } | null;
        let env: string | null = null;
        try {
          files = await findStackCompose(sftp, layout);
          if (files) env = await sftpRead(sftp, `${layout.dir}/.env`);
        } finally {
          sftp.end();
        }
        const managed = files !== null;
        const ps = await runCommand(
          session,
          stackCommand(session, layout, name, managed, "ps -a --format json"),
        );
        const services = ps.code === 0 ? parseServices(ps.output) : [];
        const declared = managed
          ? await runCommand(
              session,
              stackCommand(session, layout, name, true, "config --services"),
            )
          : { code: 1, output: "" };
        return { files, env, services, declared, managed };
      });
      if (!data.managed && data.services.length === 0) {
        return res.status(404).json({ error: "Stack not found" });
      }
      await noteHostFiles(session, name, data.files?.content ?? null, data.env);
      const declaredServices =
        data.declared.code === 0
          ? data.declared.output
              .split("\n")
              .map((line) => line.trim())
              .filter((line) => SERVICE_RE.test(line))
          : [];
      res.json({
        name,
        managed: data.managed,
        composeFile: layout.git?.composePath ?? data.files?.file ?? null,
        git: layout.git ? gitSummary(layout.git) : null,
        compose: data.files?.content ?? null,
        env: data.env,
        declaredServices,
        services: data.services,
        ...stackStateFromServices(data.services),
      });
    } catch (error) {
      fail(res, "Failed to load the stack", error, { name });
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
          async () => {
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
              removeVolumes: body.removeVolumes === true,
            })) {
              const result = await runWithLogins(session, logins, (env) =>
                stackCommand(session, layout, name, managed, args, env),
              );
              out += result.output;
              if (result.code !== 0) {
                throw Object.assign(new Error("Action failed"), {
                  output: out,
                });
              }
            }
            if (action === "destroy" && managed && body.removeFiles === true) {
              await runCommand(
                session,
                `rm -rf -- ${shellQuote(`${root}/${name}`)}`,
              );
              await bestEffort(session, name, async () => {
                await history.forget(session.hostId, name);
                if (layout.git) {
                  await removeGitDir(session, root, name);
                  await git.store.remove(session.hostId, name);
                }
              });
            }
            return out;
          },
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

  /**
   * @openapi
   * /plugin-api/docker/stacks/{sessionId}/{stackName}/logs:
   *   get:
   *     summary: Get stack logs
   *     description: The recent logs of a whole stack or one service.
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
   *       - in: query
   *         name: service
   *         schema:
   *           type: string
   *       - in: query
   *         name: tail
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The logs.
   *       400:
   *         description: Invalid service.
   *       403:
   *         description: Stack management is off.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to load logs.
   */
  router.get("/stacks/:sessionId/:stackName/logs", async (req, res) => {
    const found = await stackSession(req, res);
    if (!found) return;
    const { session, root } = found;
    const name = String(req.params.stackName);
    const service =
      typeof req.query.service === "string" ? req.query.service : "";
    if (service && !SERVICE_RE.test(service)) {
      return res.status(400).json({ error: "Invalid service" });
    }
    const tail =
      req.query.tail === "all"
        ? "all"
        : Math.min(
            Math.max(Math.floor(Number(req.query.tail)) || 500, 1),
            5000,
          );
    try {
      const read = await sessions.run(session, async () => {
        const layout = await layoutOf(session, root, name);
        const managed = await isManaged(session, layout);
        return sessions.logs(
          session,
          stackCommand(
            session,
            layout,
            name,
            managed,
            `logs --no-color --timestamps --tail ${tail}${service ? ` ${service}` : ""}`,
          ),
        );
      });
      res.json({ success: true, ...read });
    } catch (error) {
      fail(res, "Failed to load logs", error, { name });
    }
  });

  registerHistoryRoutes(router, {
    ctx,
    sessions,
    history,
    stackSession,
    noteHostFiles,
    writeStackFile,
    layoutOf,
    fail,
  });

  registerGitRoutes(router, {
    git,
    sessions,
    log,
    stackSession,
    keepFiles,
    fail,
  });
}
