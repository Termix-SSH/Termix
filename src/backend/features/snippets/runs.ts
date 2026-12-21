import { randomUUID } from "node:crypto";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import { jobs } from "../../jobs/jobs.js";
import { executeOnHost, type ExecOutcome } from "./execute-routes.js";

export const KEEP_RUNS = 20;
export const RUN_CONCURRENCY = 4;
const MAX_OUTPUT = 64 * 1024;

export type HostRunState = "waiting" | "running" | "ok" | "failed" | "skipped";

export interface HostRun {
  hostId: number;
  hostName: string;
  state: HostRunState;
  exitCode: number | null;
  output: string;
  error: string | null;
  durationMs: number | null;
}

export interface SnippetRun {
  id: string;
  jobId: string;
  snippetId: number;
  snippetName: string;
  startedAt: string;
  endedAt: string | null;
  state: "running" | "done" | "stopped";
  hosts: HostRun[];
}

function clip(text: unknown): string {
  const value = typeof text === "string" ? text : "";
  return value.length > MAX_OUTPUT ? value.slice(-MAX_OUTPUT) : value;
}

/** What one host's answer means for the results table. */
export function hostResult(outcome: ExecOutcome): Partial<HostRun> {
  const body = outcome.body;
  const exitCode = typeof body.exitCode === "number" ? body.exitCode : null;
  const ok = outcome.status === 200 && body.success === true;
  const error =
    typeof body.error === "string" && body.error
      ? body.error
      : typeof body.errorOutput === "string" && body.errorOutput
        ? body.errorOutput
        : null;
  return {
    state: ok ? "ok" : "failed",
    exitCode,
    output: clip(body.output),
    error: error ? clip(error) : null,
  };
}

/**
 * Many-host runs, kept in memory per user. Each run is a job, so it shows in
 * the bottom bar and goes on when the person leaves the page.
 */
export function createRunStore(
  run: typeof executeOnHost = executeOnHost,
  jobStore: Pick<typeof jobs, "start"> = jobs,
) {
  const byUser = new Map<string, SnippetRun[]>();

  function remember(userId: string, entry: SnippetRun) {
    const list = byUser.get(userId) ?? [];
    list.unshift(entry);
    byUser.set(userId, list.slice(0, KEEP_RUNS));
  }

  return {
    list(userId: string): SnippetRun[] {
      return byUser.get(userId) ?? [];
    },

    get(userId: string, id: string): SnippetRun | null {
      return (byUser.get(userId) ?? []).find((r) => r.id === id) ?? null;
    },

    /** Starts the run and returns at once. `done` settles when it ends. */
    start(
      ctx: PluginContext,
      input: {
        userId: string;
        snippet: { id: number; name: string; content: string };
        hosts: { id: number; name: string }[];
        inputValues: Record<string, string>;
        secretValues: Record<string, string>;
      },
    ): { run: SnippetRun; done: Promise<void> } {
      let stopped = false;
      const entry: SnippetRun = {
        id: randomUUID(),
        jobId: "",
        snippetId: input.snippet.id,
        snippetName: input.snippet.name,
        startedAt: new Date().toISOString(),
        endedAt: null,
        state: "running",
        hosts: input.hosts.map((host) => ({
          hostId: host.id,
          hostName: host.name,
          state: "waiting",
          exitCode: null,
          output: "",
          error: null,
          durationMs: null,
        })),
      };
      const total = entry.hosts.length;
      const job = jobStore.start({
        ownerId: input.userId,
        kind: "snippet-run",
        featureId: "snippets",
        title: {
          key: "jobs.title.snippetRun",
          params: { name: input.snippet.name, count: total },
        },
        hostIds: input.hosts.map((host) => host.id),
        link: { tabType: "snippets", data: { runId: entry.id } },
        persist: true,
        stop: () => {
          stopped = true;
        },
      });
      entry.jobId = job.id;
      remember(input.userId, entry);
      job.update({ progress: { done: 0, total, unit: "items" } });

      let finished = 0;
      let next = 0;
      const worker = async () => {
        while (next < total && !stopped) {
          const host = entry.hosts[next++];
          host.state = "running";
          const began = Date.now();
          const outcome = await run(
            ctx,
            input.userId,
            input.snippet.content,
            host.hostId,
            input.inputValues,
            input.secretValues,
          );
          Object.assign(host, hostResult(outcome), {
            durationMs: Date.now() - began,
          });
          finished++;
          job.update({ progress: { done: finished, total, unit: "items" } });
        }
      };

      const done = Promise.all(
        Array.from({ length: Math.min(RUN_CONCURRENCY, total) }, worker),
      ).then(() => {
        for (const host of entry.hosts) {
          if (host.state === "waiting") host.state = "skipped";
        }
        entry.endedAt = new Date().toISOString();
        const failed = entry.hosts.filter((h) => h.state === "failed").length;
        if (stopped) {
          entry.state = "stopped";
          job.stopped();
        } else {
          entry.state = "done";
          if (failed > 0) {
            job.fail({
              key: "jobs.detail.snippetRunFailed",
              params: { failed, total },
            });
          } else job.done();
        }
      });
      return { run: entry, done };
    },
  };
}

export type RunStore = ReturnType<typeof createRunStore>;
