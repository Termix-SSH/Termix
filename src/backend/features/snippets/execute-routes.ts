import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import type { SnippetRepository } from "./repository.js";
import type { ClientChannel } from "ssh2";
import {
  createSnippetExecutionResult,
  endsWithSudoPrompt,
  getSnippetExecutionTimeoutMs,
  maskSecrets,
  MAX_SUDO_ANSWERS,
  usesSudo,
  resolveSnippetCommand,
} from "./execution.js";
import { classifySshError, CommandTimeoutError } from "./ssh-errors.js";
import {
  MissingSecretsError,
  recordSecretUse,
  type SecretStore,
} from "./secrets.js";
import { extractSecretNames } from "../../../types/snippets/variables.js";
import { stringValues, getAccessibleSnippet } from "./route-helpers.js";
import { actor, logError } from "../shared/requests.js";

/** The sudo password a host's terminal would fill, or its SSH password. */
async function hostSudoPassword(
  ctx: FeatureContext,
  hostId: number,
): Promise<string | undefined> {
  const host = await ctx.ssh.resolveHost(hostId).catch(() => null);
  const value = host?.sudoPassword || host?.password;
  return typeof value === "string" && value ? value : undefined;
}

export interface ExecOutcome {
  status: number;
  body: Record<string, unknown>;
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
  const mask = (text: string) => maskSecrets(text, secretValues);
  try {
    connection = await ctx.ssh.connect(targetId, {
      purpose: "plugin",
      timeoutMs: 30000,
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

    const client = connection.client as import("ssh2").Client;
    let output = "";
    let errorOutput = "";

    // Opt in: answer sudo's prompt with the host's sudo password, as the
    // terminal does. sudo only prompts on a pty.
    const sudoPassword =
      usesSudo(resolvedCommand) &&
      (await ctx.settings.getUser<boolean>(userId, "fillSudoPassword")) === true
        ? await hostSudoPassword(ctx, targetId)
        : undefined;
    let sudoAnswers = 0;

    const result = await new Promise<
      ReturnType<typeof createSnippetExecutionResult>
    >((resolve, reject) => {
      // The server wide limit and the caller's own, whichever is shorter.
      const caps = [getSnippetExecutionTimeoutMs(), limits.timeoutMs].filter(
        (value): value is number => !!value,
      );
      const timeoutMs = caps.length ? Math.min(...caps) : undefined;
      let timeout: NodeJS.Timeout | undefined;

      client.on("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });

      const onExec = (err: Error | undefined, stream: ClientChannel) => {
        if (err) return reject(err);

        limits.signal?.addEventListener(
          "abort",
          () => {
            stream.close();
            reject(new Error("The run was stopped"));
          },
          { once: true },
        );

        if (timeoutMs) {
          timeout = setTimeout(() => {
            stream.close();
            reject(new CommandTimeoutError(timeoutMs, output, errorOutput));
          }, timeoutMs);
        }

        stream.on("close", (exitCode: number | null) => {
          clearTimeout(timeout);
          resolve(createSnippetExecutionResult(exitCode, output, errorOutput));
        });
        stream.on("data", (data: Buffer) => {
          output += data.toString();
          if (
            sudoPassword &&
            sudoAnswers < MAX_SUDO_ANSWERS &&
            endsWithSudoPrompt(output)
          ) {
            sudoAnswers++;
            stream.write(`${sudoPassword}\n`);
          }
        });
        stream.stderr.on("data", (data: Buffer) => {
          errorOutput += data.toString();
        });
      };

      if (sudoPassword) client.exec(resolvedCommand, { pty: true }, onExec);
      else client.exec(resolvedCommand, onExec);
    });

    return {
      status: 200,
      body: {
        ...result,
        output: mask(result.output),
        ...(result.error ? { error: mask(result.error) } : {}),
      },
    };
  } catch (err) {
    // The command ran but outlived the limit: not an internal error, and
    // what it printed so far is still worth returning.
    if (err instanceof CommandTimeoutError) {
      return {
        status: 504,
        body: {
          error: `Command timed out after ${err.timeoutMs / 1000}s`,
          code: "COMMAND_TIMEOUT",
          output: mask(err.output),
          errorOutput: mask(err.errorOutput),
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

    let secretValues: Record<string, string> = {};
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

      const secretNames = extractSecretNames(snippet.content);
      if (secretNames.length > 0) {
        try {
          secretValues = secrets
            ? await secrets.resolve(userId, secretNames)
            : {};
          await recordSecretUse(ctx, req, secretNames, snippet.id, true);
        } catch (err) {
          if (!(err instanceof MissingSecretsError)) throw err;
          await recordSecretUse(ctx, req, secretNames, snippet.id, false);
          return res.status(400).json({
            error: err.message,
            code: "MISSING_SECRETS",
            missing: err.names,
          });
        }
      }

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
