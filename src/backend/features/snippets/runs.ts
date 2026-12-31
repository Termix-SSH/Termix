import { randomUUID } from "node:crypto";
import { jobs } from "../../jobs/jobs.js";
import type { FeatureContext } from "../types.js";
import { executeOnHost, type ExecOutcome } from "./execute-routes.js";
import { keepTail } from "./output.js";

export const KEEP_RUNS = 20;
const RUN_CONCURRENCY = 4;
export const MAX_RUN_HOSTS = 200;
/** What a run keeps of each stream, shared between its hosts. */
const RUN_OUTPUT = 1024 * 1024;
const MOST_PER_HOST = 64 * 1024;
const LEAST_PER_HOST = 4 * 1024;

type HostRunState = "waiting" | "running" | "ok" | "failed" | "skipped";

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
  /** Set when a schedule started it. */
  scheduleId?: number;
  /** Why a scheduled run reached no host. */
  error?: string;
}

const outputPerHost = (hosts: number) =>
  Math.max(
    LEAST_PER_HOST,
    Math.min(MOST_PER_HOST, Math.floor(RUN_OUTPUT / hosts)),
  );

/** What one host's answer means for the results table. */
export function hostResult(outcome: ExecOutcome, hosts = 1): Partial<HostRun> {
  const body = outcome.body;
  const max = outputPerHost(hosts);
  const clip = (text: unknown) =>
    typeof text === "string" ? keepTail(text, max) : "";
  const exitCode = typeof body.exitCode === "number" ? body.exitCode : null;
  const ok = outcome.status === 200 && body.success === true;
  const error = clip(body.error) || clip(body.errorOutput) || null;
  return {
    state: body.stopped ? "skipped" : ok ? "ok" : "failed",
    exitCode,
    output: clip(body.output),
    error,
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

  /** Scheduled runs are counted apart, so they never push out your own. */
  function remember(userId: string, entry: SnippetRun) {
    const list = byUser.get(userId) ?? [];
    list.unshift(entry);
    const seen = { manual: 0, scheduled: 0 };
    byUser.set(
      userId,
      list.filter(
        (run) =>
          ++seen[run.scheduleId === undefined ? "manual" : "scheduled"] <=
          KEEP_RUNS,
      ),
    );
  }

  return {
    list(userId: string): SnippetRun[] {
      return byUser.get(userId) ?? [];
    },

    get(userId: string, id: string): SnippetRun | null {
      return (byUser.get(userId) ?? []).find((r) => r.id === id) ?? null;
    },

    /** A scheduled run that could not start, kept with the reason. */
    fail(
      userId: string,
      snippet: { id: number; name: string },
      scheduleId: number,
      error: string,
    ): SnippetRun {
      const now = new Date().toISOString();
      const entry: SnippetRun = {
        id: randomUUID(),
        jobId: "",
        snippetId: snippet.id,
        snippetName: snippet.name,
        startedAt: now,
        endedAt: now,
        state: "done",
        hosts: [],
        scheduleId,
        error,
      };
      const job = jobStore.start({
        ownerId: userId,
        kind: "snippet-run",
        featureId: "snippets",
        title: {
          key: "jobs.title.snippetScheduledRun",
          params: { name: snippet.name },
        },
        link: { tabType: "snippets", data: { runId: entry.id } },
        persist: true,
      });
      entry.jobId = job.id;
      remember(userId, entry);
      job.fail({
        key: "jobs.detail.snippetScheduleFailed",
        params: { reason: error },
      });
      return entry;
    },

    /** Starts the run and returns at once. `done` settles when it ends. */
    start(
      ctx: FeatureContext,
      input: {
        userId: string;
        snippet: { id: number; name: string; content: string };
        hosts: { id: number; name: string }[];
        inputValues: Record<string, string>;
        secretValues: Record<string, string>;
        scheduleId?: number;
        /** How one host is run, when a schedule adds its own checks. */
        runHost?: (hostId: number, stop: AbortSignal) => Promise<ExecOutcome>;
      },
    ): { run: SnippetRun; done: Promise<void> } {
      const stopping = new AbortController();
      const { signal } = stopping;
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
        ...(input.scheduleId !== undefined && {
          scheduleId: input.scheduleId,
        }),
      };
      const total = entry.hosts.length;
      const job = jobStore.start({
        ownerId: input.userId,
        kind: "snippet-run",
        featureId: "snippets",
        title: {
          key:
            input.scheduleId === undefined
              ? "jobs.title.snippetRun"
              : "jobs.title.snippetScheduledRun",
          params: { name: input.snippet.name, count: total },
        },
        hostIds: input.hosts.map((host) => host.id),
        link: { tabType: "snippets", data: { runId: entry.id } },
        persist: true,
        stop: () => stopping.abort(),
      });
      entry.jobId = job.id;
      remember(input.userId, entry);
      job.update({ progress: { done: 0, total, unit: "items" } });

      /** A host that throws fails on its own and the others go on. */
      const outcomeOf = async (hostId: number): Promise<ExecOutcome> => {
        try {
          return await (input.runHost
            ? input.runHost(hostId, signal)
            : run(
                ctx,
                input.userId,
                input.snippet.content,
                hostId,
                input.inputValues,
                input.secretValues,
                { signal },
              ));
        } catch (error) {
          ctx.log.error("A snippet run failed on a host", error);
          return { status: 500, body: { error: "Failed to run on this host" } };
        }
      };

      let finished = 0;
      let next = 0;
      const worker = async () => {
        while (next < total && !signal.aborted) {
          const host = entry.hosts[next++];
          host.state = "running";
          const began = Date.now();
          const outcome = await outcomeOf(host.hostId);
          Object.assign(host, hostResult(outcome, total), {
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
        if (signal.aborted) {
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
