import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import { untilAborted } from "../../hosts/connect/until-aborted.js";
import type { SnippetRepository } from "./repository.js";
import {
  createSnippetExecutionResult,
  getSnippetExecutionTimeoutMs,
  usesSudo,
  resolveSnippetCommand,
} from "./execution.js";
import { OutputTail } from "./output.js";
import { RunStoppedError, runRemoteCommand } from "./remote-command.js";
import { classifySshError, CommandTimeoutError } from "./ssh-errors.js";
import type { SecretStore } from "./secrets.js";
import {
  stringValues,
  getAccessibleSnippet,
  secretsForRequest,
} from "./route-helpers.js";
import { actor, logError } from "../shared/requests.js";
import { promptPassword } from "../shared/sudo.js";

/** The sudo password a host's terminal would fill, or its SSH password. */
async function hostSudoPassword(
  ctx: FeatureContext,
  hostId: number,
): Promise<string | undefined> {
  const host = await ctx.ssh.resolveHost(hostId).catch(() => null);
  return promptPassword(host);
}

export interface ExecOutcome {
  status: number;
  body: Record<string, unknown>;
}

/** What the run gives back when somebody stopped it. */
function stopped(output: string, errorOutput: string): ExecOutcome {
  return {
    status: 200,
    body: {
      success: false,
      stopped: true,
      exitCode: null,
      output,
      ...(errorOutput ? { error: errorOutput } : {}),
    },
  };
}

/** The status and body for a command that did not come to an end. */
async function failedRun(
  ctx: FeatureContext,
  targetId: number,
  err: unknown,
): Promise<ExecOutcome> {
  // The command ran but outlived the limit: not an internal error, and
  // what it printed so far is still worth returning.
  if (err instanceof CommandTimeoutError) {
    return {
      status: 504,
      body: {
        error: `Command timed out after ${err.timeoutMs / 1000}s`,
        code: "COMMAND_TIMEOUT",
        output: err.output,
        errorOutput: err.errorOutput,
      },
    };
  }
  const host = await ctx.ssh.resolveHost(targetId).catch(() => null);
  const target = host ? `${host.username}@${host.ip}` : `host ${targetId}`;
  const failure = classifySshError(err, target);
  if (failure) {
    ctx.log.warn(`Snippet execution failed: ${failure.error}`);
    return {
      status: failure.status,
      body: { error: failure.error, code: failure.code },
    };
  }
  logError(ctx, "Failed to execute snippet", err, "snippet_execute_failed");
  return { status: 500, body: { error: "Failed to execute snippet" } };
}

/**
 * Runs a resolved snippet on one host the user may edit and says what to
 * answer: the result, or the error status and body. Never throws.
 */
export async function executeOnHost(
  ctx: FeatureContext,
  userId: string,
  content: string,
  targetId: number,
  inputValues: Record<string, string>,
  secretValues: Record<string, string>,
  limits: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<ExecOutcome> {
  let connection: Awaited<ReturnType<typeof ctx.ssh.connect>> | undefined;
  let streams: { stdout: OutputTail; stderr: OutputTail } | undefined;
  try {
    const opening = ctx.ssh.connect(targetId, {
      purpose: "plugin",
      timeoutMs: 30000,
    });
    // Stop does not wait for a slow connect. One that still arrives is closed.
    connection = await untilAborted(opening, limits.signal).catch((error) => {
      if (!limits.signal?.aborted) throw error;
      void opening.then((late) => late.dispose()).catch(() => {});
      throw new RunStoppedError();
    });

    // Fields are part of the configuration, so "connect" does not read them.
    const fields =
      content.includes("{{host.field.") &&
      (await ctx.hosts.checkAccess(targetId, "view")).hasAccess
        ? connection.host.customFields
        : undefined;
    const resolvedCommand = resolveSnippetCommand(
      content,
      {
        ip: connection.host.ip,
        username: connection.host.username,
        port: connection.host.port,
        name: connection.host.name as string | undefined,
        customFields: fields,
      },
      inputValues,
      secretValues,
    );

    // Opt in: answer sudo's prompt with the host's sudo password, as the
    // terminal does. sudo only prompts on a pty.
    const sudoPassword =
      usesSudo(resolvedCommand) &&
      (await ctx.settings.getUser<boolean>(userId, "fillSudoPassword")) === true
        ? await hostSudoPassword(ctx, targetId)
        : undefined;

    const hidden = sudoPassword
      ? { ...secretValues, "sudo password": sudoPassword }
      : secretValues;
    streams = {
      stdout: new OutputTail(hidden),
      stderr: new OutputTail(hidden),
    };

    // The server wide limit and the caller's own, whichever is shorter.
    const caps = [getSnippetExecutionTimeoutMs(), limits.timeoutMs].filter(
      (value): value is number => !!value,
    );
    const exit = await runRemoteCommand(
      connection.client as import("ssh2").Client,
      resolvedCommand,
      {
        ...streams,
        sudoPassword,
        timeoutMs: caps.length ? Math.min(...caps) : undefined,
        signal: limits.signal,
      },
    );

    return {
      status: 200,
      body: {
        ...createSnippetExecutionResult(
          exit.exitCode,
          streams.stdout.text(),
          streams.stderr.text(),
          exit.signal,
        ),
      },
    };
  } catch (err) {
    if (err instanceof RunStoppedError) {
      return stopped(
        streams?.stdout.text() ?? "",
        streams?.stderr.text() ?? "",
      );
    }
    return failedRun(ctx, targetId, err);
  } finally {
    connection?.dispose();
  }
}

export function registerExecuteRoutes(
  router: Router,
  repo: SnippetRepository,
  ctx: FeatureContext,
  secrets?: SecretStore,
): void {
  /**
   * @openapi
   * /plugin-api/snippets/execute:
   *   post:
   *     summary: Run a snippet on a host over SSH
   *     description: Needs no snippets.* permission beyond an accessible snippet and host - running one has never required a separate grant.
   *     tags:
   *       - Snippets
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               snippetId:
   *                 type: integer
   *               hostId:
   *                 type: integer
   *               inputValues:
   *                 type: object
   *                 description: >
   *                   Resolved values for $INPUT_n placeholders, keyed by
   *                   "INPUT_n". $HOST/$USER/$PORT/$NAME are resolved
   *                   server-side from the target host.
   *                 additionalProperties:
   *                   type: string
   *     responses:
   *       200:
   *         description: >
   *           Snippet ran. A nonzero exit is not an error here: success is
   *           false, exitCode holds the code (null if the host sent none) and
   *           output/error carry what the command printed.
   *       400:
   *         description: Snippet ID and host ID are required, or the snippet is a note.
   *       403:
   *         description: No edit access to the host.
   *       404:
   *         description: Snippet or host not found.
   *       409:
   *         description: >
   *           The host key was rejected (code SSH_HOST_KEY_REJECTED), usually
   *           because it changed. Open a Terminal connection to the host to
   *           verify and accept the new key.
   *       422:
   *         description: >
   *           Authentication to the host failed (code SSH_AUTH_FAILED), e.g.
   *           "Authentication failed for root@10.0.0.5".
   *       502:
   *         description: >
   *           The host could not be reached (code SSH_HOST_UNREACHABLE):
   *           connection refused or reset, host or network unreachable, or
   *           the hostname could not be resolved.
   *       504:
   *         description: >
   *           Timed out connecting to the host (code SSH_TIMEOUT), or the
   *           command ran past SNIPPET_EXECUTION_TIMEOUT_SECONDS (code
   *           COMMAND_TIMEOUT, with the output printed so far in output and
   *           errorOutput).
   *       500:
   *         description: Internal error.
   */
  router.post("/execute", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const { snippetId, hostId, inputValues } = req.body ?? {};

    if (!snippetId || !hostId) {
      return res
        .status(400)
        .json({ error: "Snippet ID and Host ID are required" });
    }

    try {
      const snippet = await getAccessibleSnippet(
        repo,
        parseInt(snippetId, 10),
        userId,
      );
      if (!snippet) return res.status(404).json({ error: "Snippet not found" });

      if (snippet.isNote) {
        return res
          .status(400)
          .json({ error: "Notes cannot be executed on a host" });
      }

      const targetId = Number(hostId);
      if (!Number.isSafeInteger(targetId) || targetId < 1) {
        return res.status(400).json({ error: "Invalid host ID" });
      }
      const access = await ctx.hosts.checkAccess(targetId, "edit");
      if (!access.hasAccess) {
        return res.status(403).json({ error: "Host edit access required" });
      }

      const secretValues = await secretsForRequest(
        ctx,
        req,
        res,
        userId,
        snippet,
        secrets,
      );
      if (!secretValues) return;

      const outcome = await executeOnHost(
        ctx,
        userId,
        snippet.content,
        targetId,
        stringValues(inputValues),
        secretValues,
      );
      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      logError(ctx, "Failed to execute snippet", err, "snippet_execute_failed");
      res.status(500).json({ error: "Failed to execute snippet" });
    }
  });
}
