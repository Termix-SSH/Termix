import type { Router } from "express";
import {
  STACK_NAME_RE as NAME_RE,
  STACK_SERVICE_RE as SERVICE_RE,
  parseJsonLines,
  parseServices,
  parseStackStatus,
  stackStateFromServices,
  type StackSummary,
} from "../../hosts/scripts/index.js";
import { getSftp, runCommand, sftpDirs, sftpRead } from "./stack-io.js";
import { findStackCompose, stackLayout } from "./layout.js";
import { checkDue, gitSummary, updateAvailable } from "./git/routes.js";
import type { DockerSession } from "./sessions.js";
import { str, type StackScope } from "./stack-scope.js";
import type { StackVersions } from "./stack-versions.js";
import { ownService } from "./self.js";

type ListedStack = StackSummary & {
  /** Termix runs in this stack. */
  self?: boolean;
  git?: { updateAvailable: boolean; checkDue: boolean };
};

async function loadProjects(scope: StackScope, session: DockerSession) {
  const result = await runCommand(
    session,
    scope.compose(session, "ls -a --format json") + " 2>&1",
  );
  if (result.code !== 0) {
    throw new Error(result.output.trim() || "Compose is not available");
  }
  return parseJsonLines(result.output);
}

/** The folders in the stacks folder that hold a compose file. */
async function folderStacks(
  scope: StackScope,
  session: DockerSession,
  root: string,
): Promise<Map<string, ListedStack>> {
  const records = new Map(
    (await scope.git.store.list(session.hostId)).map((r) => [r.stack, r]),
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
  return byName;
}

/** Stacks in the stacks folder plus every other compose project. */
async function listStacks(
  scope: StackScope,
  session: DockerSession,
  root: string,
): Promise<ListedStack[]> {
  const projects = await loadProjects(scope, session);
  const byName = await folderStacks(scope, session, root);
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
  const mine = await ownService(session);
  const own = mine && byName.get(mine.project);
  if (own) own.self = true;
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Listing, loading and logs. */
export function registerStackReadRoutes(
  router: Router,
  scope: StackScope,
  { noteHostFiles }: StackVersions,
) {
  const {
    sessions,
    layoutOf,
    adminEnabled,
    stackSession,
    fail,
    stackCommand,
    isManaged,
    canEdit,
  } = scope;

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
      const stacks = await sessions.run(session, () =>
        listStacks(scope, session, root),
      );
      res.json({ root, stacks });
    } catch (error) {
      fail(res, "Failed to list stacks", error, { hostId: session.hostId });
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
      const editor = await canEdit(session);
      const mine = await sessions.run(session, () => ownService(session));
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
        env: editor ? data.env : null,
        declaredServices,
        services: data.services,
        ...stackStateFromServices(data.services),
        ...(mine?.project === name ? { self: true } : {}),
      });
    } catch (error) {
      fail(res, "Failed to load the stack", error, { name });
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
}
