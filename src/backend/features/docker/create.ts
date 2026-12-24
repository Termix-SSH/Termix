// New containers, a container's restart policy, and registry logins.
import type { Request, Response, Router } from "express";
import {
  containerArgs,
  envFileText,
  IMAGE_REF_RE,
  parseSpec,
  RESTART_POLICIES,
  specProblem,
  type ContainerSpec,
  type ImageDefaults,
} from "../../../types/docker-create.js";
import { shellQuote } from "../../hosts/scripts/index.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { FeatureLogger } from "../shared/logger.js";
import { sendFailure } from "../shared/responses.js";
import type { FeatureContext } from "../types.js";
import { containerCommand, type DockerCli } from "./docker-cli.js";
import { CONTAINER_ID_RE } from "./helpers.js";
import { asDockerJob } from "./jobs.js";
import {
  LoginError,
  loginsFor,
  parseLoginChoice,
  pullImage,
  runWithLogins,
  saveLogin,
  savedLogins,
} from "./logins.js";
import { DOCKER_HUB, normalizeRegistry } from "./registry.js";
import type { DockerSession, DockerSessions } from "./sessions.js";
import { runScript } from "./stack-io.js";

export type { ImageDefaults };

const NOTHING: ImageDefaults = {
  present: false,
  ports: [],
  volumes: [],
  env: [],
  command: "",
  user: "",
};

const quoteArg = (arg: string) =>
  /^[A-Za-z0-9_./:=@,-]+$/.test(arg) ? arg : shellQuote(arg);

/** What an image asks for, from its inspect output. */
export function parseImageDefaults(output: string): ImageDefaults {
  let config: Record<string, unknown>;
  try {
    const [image] = JSON.parse(output) as Array<Record<string, unknown>>;
    config = (image.Config ?? {}) as Record<string, unknown>;
  } catch {
    return NOTHING;
  }
  const keys = (value: unknown) =>
    Object.keys((value ?? {}) as Record<string, unknown>).sort();
  return {
    present: true,
    ports: keys(config.ExposedPorts).flatMap((key) => {
      const [container, protocol] = key.split("/");
      if (!/^\d+$/.test(container)) return [];
      return [{ container, protocol: protocol === "udp" ? "udp" : "tcp" }];
    }),
    volumes: keys(config.Volumes),
    env: (Array.isArray(config.Env) ? config.Env : [])
      .filter((item): item is string => typeof item === "string")
      .map((item) => {
        const at = item.indexOf("=");
        return at < 0
          ? { key: item, value: "" }
          : { key: item.slice(0, at), value: item.slice(at + 1) };
      }),
    command: (Array.isArray(config.Cmd) ? (config.Cmd as string[]) : [])
      .map(quoteArg)
      .join(" "),
    user: typeof config.User === "string" ? config.User : "",
    start: {
      entrypoint: Array.isArray(config.Entrypoint)
        ? (config.Entrypoint as string[])
        : null,
      workingDir:
        typeof config.WorkingDir === "string" ? config.WorkingDir : "",
      healthcheck: config.Healthcheck ?? null,
      labels: (config.Labels ?? {}) as Record<string, string>,
    },
  };
}

/**
 * The script that makes the container. Env values come on stdin into a file
 * only this user can read, which is deleted when the script ends.
 */
export function createScript(
  cli: DockerCli,
  spec: ContainerSpec,
): { script: string; stdin: string } {
  const marker = "\0";
  const args = containerArgs(spec, marker)
    .map((arg) => (arg === marker ? '"$f"' : shellQuote(arg)))
    .join(" ");
  const command = `${containerCommand(cli, `create ${args}`)} 2>&1`;
  if (spec.env.length === 0) return { script: command, stdin: "" };
  return {
    script: [
      "umask 077",
      "f=$(mktemp) || exit 1",
      `trap 'rm -f "$f"' EXIT`,
      "trap 'exit 1' HUP INT TERM",
      'cat > "$f"',
      command,
    ].join("\n"),
    stdin: envFileText(spec),
  };
}

interface Deps {
  ctx: FeatureContext;
  sessions: DockerSessions;
  log: FeatureLogger;
  sessionOf: (req: Request, res: Response) => DockerSession | null;
  canChange: (session: DockerSession, res: Response) => Promise<boolean>;
}

export function registerCreate(
  router: Router,
  { ctx, sessions, log, sessionOf, canChange }: Deps,
): void {
  const fail = (
    res: Response,
    session: DockerSession,
    message: string,
    error: unknown,
  ) => {
    if (error instanceof LoginError) {
      return res
        .status(error.status)
        .json({ success: false, error: error.message });
    }
    const output = (error as { output?: string }).output;
    if (output !== undefined) {
      return res
        .status(422)
        .json({ success: false, error: output.trim() || message });
    }
    log.error(message, error, { hostId: session.hostId });
    sendFailure(res, error, message);
  };

  const needsPosix = (session: DockerSession, res: Response) => {
    if (!session.isWindows) return false;
    res.status(400).json({ error: "This needs a Linux or macOS host" });
    return true;
  };

  /**
   * @openapi
   * /plugin-api/docker/image-defaults/{sessionId}:
   *   get:
   *     summary: What an image asks for
   *     description: The exposed ports, volumes, env, command and user of an image already on the host, to prefill a new container.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: image
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The image defaults, with present false when the image is not on the host.
   *       400:
   *         description: Bad image name, or SSH session not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to read the image.
   */
  router.get("/image-defaults/:sessionId", async (req, res) => {
    const image = typeof req.query.image === "string" ? req.query.image : "";
    if (!IMAGE_REF_RE.test(image)) {
      return res.status(400).json({ error: "That is not a valid image" });
    }
    const session = sessionOf(req, res);
    if (!session) return;
    try {
      const output = await sessions.run(session, () =>
        sessions.exec(
          session,
          containerCommand(
            session.cli,
            `image inspect ${session.isWindows ? image : shellQuote(image)}`,
            session.isWindows,
          ),
        ),
      );
      res.json(parseImageDefaults(output));
    } catch (error) {
      if (/no such|not found|not known/i.test(getErrorMessage(error, ""))) {
        return res.json(NOTHING);
      }
      fail(res, session, "Failed to read the image", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/create/{sessionId}:
   *   post:
   *     summary: Create a container
   *     description: Pulls the image when it is missing, creates the container and starts it unless start is false. Needs edit access to the host.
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
   *             required: [spec]
   *             properties:
   *               spec:
   *                 type: object
   *                 properties:
   *                   name:
   *                     type: string
   *                   image:
   *                     type: string
   *                   ports:
   *                     type: array
   *                     items:
   *                       type: object
   *                   mounts:
   *                     type: array
   *                     items:
   *                       type: object
   *                   env:
   *                     type: array
   *                     items:
   *                       type: object
   *                   network:
   *                     type: string
   *                   restart:
   *                     type: string
   *                     enum: ["no", unless-stopped, always, on-failure]
   *                   command:
   *                     type: string
   *                   user:
   *                     type: string
   *                   memory:
   *                     type: string
   *                   cpus:
   *                     type: string
   *                   labels:
   *                     type: array
   *                     items:
   *                       type: object
   *                   privileged:
   *                     type: boolean
   *               start:
   *                 type: boolean
   *               login:
   *                 type: object
   *                 description: A registry login for the pull, a saved credentialId or a username and password.
   *     responses:
   *       200:
   *         description: The container was created.
   *       400:
   *         description: Something in the form is not valid, or SSH session not found.
   *       403:
   *         description: No edit access to this host, or the credential can't be used.
   *       422:
   *         description: The runtime refused. With containerId set the container was made but did not start.
   *       500:
   *         description: Failed to create the container.
   */
  router.post("/create/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (!(await canChange(session, res))) return;
    if (needsPosix(session, res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const spec = parseSpec(body.spec);
    const problem = specProblem(spec);
    if (problem) {
      return res
        .status(400)
        .json({ error: `Check the ${problem.field} field`, problem });
    }
    const start = body.start !== false;
    try {
      const made = await sessions.run(session, () =>
        asDockerJob(
          session,
          "docker-create",
          {
            key: "jobs.title.dockerCreate",
            params: { name: spec.name || spec.image },
          },
          async () => {
            const present = await runScript(
              session,
              `${containerCommand(session.cli, `image inspect ${shellQuote(spec.image)}`)} >/dev/null 2>&1`,
            );
            if (present.code !== 0) {
              await pullImage(
                ctx,
                session,
                spec.image,
                parseLoginChoice(body.login),
              );
            }
            const { script, stdin } = createScript(session.cli, spec);
            const created = await runScript(session, script, stdin);
            const id = /^[0-9a-f]{64}$/m.exec(created.output)?.[0];
            if (created.code !== 0 || !id) {
              throw Object.assign(new Error("Create failed"), {
                output: created.output,
              });
            }
            log.info("Docker container created", {
              hostId: session.hostId,
              containerId: id,
              image: spec.image,
              privileged: spec.privileged,
            });
            if (!start) return { id, error: "" };
            const started = await runScript(
              session,
              `${containerCommand(session.cli, `start ${id}`)} 2>&1`,
            );
            return {
              id,
              error: started.code === 0 ? "" : started.output.trim(),
            };
          },
        ),
      );
      if (made.error) {
        return res
          .status(422)
          .json({ success: false, containerId: made.id, error: made.error });
      }
      res.json({ success: true, containerId: made.id });
    } catch (error) {
      fail(res, session, "Failed to create the container", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/containers/{sessionId}/{containerId}/restart-policy:
   *   put:
   *     summary: Change a container's restart policy
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [restart]
   *             properties:
   *               restart:
   *                 type: string
   *                 enum: ["no", unless-stopped, always, on-failure]
   *     responses:
   *       200:
   *         description: The policy was changed.
   *       400:
   *         description: Unknown policy, or SSH session not found.
   *       403:
   *         description: No edit access to this host.
   *       422:
   *         description: The runtime refused.
   *       500:
   *         description: Failed to change the policy.
   */
  router.put(
    "/containers/:sessionId/:containerId/restart-policy",
    async (req, res) => {
      const session = sessionOf(req, res);
      if (!session) return;
      if (!(await canChange(session, res))) return;
      const containerId = String(req.params.containerId);
      if (!CONTAINER_ID_RE.test(containerId)) {
        return res.status(400).json({ error: "Invalid container ID" });
      }
      const policy = RESTART_POLICIES.find(
        (value) => value === (req.body ?? {}).restart,
      );
      if (!policy) {
        return res.status(400).json({ error: "Unknown restart policy" });
      }
      try {
        await sessions.run(session, () =>
          sessions.exec(
            session,
            containerCommand(
              session.cli,
              `update --restart=${policy} ${containerId}`,
              session.isWindows,
            ),
          ),
        );
        res.json({ success: true });
      } catch (error) {
        log.warn("Could not change a restart policy", {
          hostId: session.hostId,
          containerId,
        });
        res.status(422).json({
          success: false,
          error: getErrorMessage(error, "The policy was not changed"),
        });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/docker/registries/{sessionId}:
   *   get:
   *     summary: List the saved registry logins of a host
   *     description: Which of the caller's credentials each registry uses on this host.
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
   *         description: Registry names and credential ids.
   *       400:
   *         description: SSH session not found or not connected.
   */
  router.get("/registries/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    const saved = await savedLogins(ctx, session.userId, session.hostId);
    res.json({
      logins: Object.entries(saved).map(([registry, credentialId]) => ({
        registry,
        credentialId,
      })),
    });
  });

  /**
   * @openapi
   * /plugin-api/docker/registries/{sessionId}:
   *   post:
   *     summary: Log in to a registry
   *     description: Checks a login by signing in from the host. A saved credential is remembered for this registry on this host. With keep the host stays logged in, else nothing is left on it.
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
   *             required: [registry]
   *             properties:
   *               registry:
   *                 type: string
   *               credentialId:
   *                 type: integer
   *               username:
   *                 type: string
   *               password:
   *                 type: string
   *               keep:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Logged in.
   *       400:
   *         description: Bad registry or login, or SSH session not found.
   *       403:
   *         description: No edit access to this host, or the credential can't be used.
   *       422:
   *         description: The registry refused the login.
   *       500:
   *         description: Failed to log in.
   *   delete:
   *     summary: Forget a registry login
   *     description: Removes the saved credential for the registry and logs the host out of it.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: registry
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Forgotten.
   *       400:
   *         description: Bad registry, or SSH session not found.
   *       403:
   *         description: No edit access to this host.
   *       500:
   *         description: Failed to log out.
   */
  router.post("/registries/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (!(await canChange(session, res))) return;
    if (needsPosix(session, res)) return;
    const registry = normalizeRegistry((req.body ?? {}).registry);
    const choice = parseLoginChoice(req.body);
    if (!registry || !choice) {
      return res
        .status(400)
        .json({ error: "A registry and a login are needed" });
    }
    try {
      await sessions.run(session, async () => {
        const logins = await loginsFor(
          ctx,
          session.userId,
          session.hostId,
          [registry],
          { ...choice, remember: false },
        );
        const result = await runWithLogins(
          session,
          logins,
          () => "true",
          choice.keep,
        );
        if (result.code !== 0) {
          throw Object.assign(new Error("Login failed"), {
            output: result.output,
          });
        }
        if (choice.credentialId) {
          await saveLogin(
            ctx,
            session.userId,
            session.hostId,
            registry,
            choice.credentialId,
          );
        }
      });
      res.json({ success: true });
    } catch (error) {
      fail(res, session, "Failed to log in", error);
    }
  });

  router.delete("/registries/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    if (!(await canChange(session, res))) return;
    const registry = normalizeRegistry(req.query.registry);
    if (!registry) return res.status(400).json({ error: "Bad registry name" });
    try {
      await sessions.run(session, async () => {
        await saveLogin(ctx, session.userId, session.hostId, registry, null);
        if (session.isWindows) return;
        const server =
          registry === DOCKER_HUB ? "" : ` ${shellQuote(registry)}`;
        await runScript(
          session,
          `${containerCommand(session.cli, `logout${server}`)} 2>&1`,
        );
      });
      res.json({ success: true });
    } catch (error) {
      fail(res, session, "Failed to log out", error);
    }
  });
}
