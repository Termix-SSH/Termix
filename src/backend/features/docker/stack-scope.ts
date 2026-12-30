import type { Request, Response } from "express";
import { shellQuote } from "../../hosts/scripts/index.js";
import { containerCommand } from "./docker-cli.js";
import { getSftp, runCommand } from "./stack-io.js";
import { createFileHistory } from "./history.js";
import { findStackCompose, stackLayout, type StackLayout } from "./layout.js";
import { createGitService } from "./git/service.js";
import { readStacksHostSettings } from "./host-settings.js";
import { sendFailure } from "../shared/responses.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { DockerSession, DockerSessions } from "./sessions.js";
import type { FeatureContext } from "../types.js";

export interface StackDeps {
  ctx: FeatureContext;
  sessions: DockerSessions;
  log: FeatureLogger;
  sessionOf: (req: Request, res: Response) => DockerSession | null;
  canChange: (session: DockerSession, res: Response) => Promise<boolean>;
}

export type StackScope = ReturnType<typeof createStackScope>;

export const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

/** What every stack route needs. */
export function createStackScope({
  ctx,
  sessions,
  log,
  sessionOf,
  canChange,
}: StackDeps) {
  const history = createFileHistory(ctx);
  const git = createGitService(ctx);

  const layoutOf = async (
    session: DockerSession,
    root: string,
    name: string,
  ): Promise<StackLayout> =>
    stackLayout(root, name, await git.store.get(session.hostId, name));

  const compose = (session: DockerSession, args: string, env = "") =>
    containerCommand(session.cli, `compose ${args}`, false, env);

  /** Why this host can't run stacks. Older Compose lacks what they use. */
  const composeProblem = async (session: DockerSession) => {
    if (session.composeReady) return null;
    const result = await runCommand(
      session,
      `${compose(session, "version")} 2>&1`,
    ).catch(() => null);
    // A lost connection is reported by the route's own command.
    if (!result) return null;
    const old = /podman-compose version|docker-compose version 1\./;
    if (result.code === 0 && !old.test(result.output)) {
      session.composeReady = true;
      return null;
    }
    return session.cli.runtime === "podman"
      ? "Stacks on Podman need Docker Compose v2 as the compose provider. Install it on this host."
      : "Stacks need Docker Compose v2 (the docker compose command), which this host does not have.";
  };

  const adminEnabled = async () =>
    (await ctx.settings.get<boolean>("stacksEnabled")) === true;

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
    const problem = await composeProblem(session);
    if (problem) {
      res.status(422).json({ error: problem, code: "STACKS_NO_COMPOSE" });
      return null;
    }
    return { session, root: host.root };
  };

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

  /** Env files hold secrets, so only editors read them. */
  const canEdit = async (session: DockerSession) =>
    (await ctx.hosts.checkAccess(session.hostId, "edit")).hasAccess;

  return {
    ctx,
    sessions,
    log,
    history,
    git,
    layoutOf,
    adminEnabled,
    stackSession,
    compose,
    fail,
    stackCommand,
    isManaged,
    bestEffort,
    canEdit,
  };
}
