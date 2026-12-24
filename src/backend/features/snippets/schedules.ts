/**
 * Snippets that run on their own. A schedule runs as the person who made it,
 * with whatever they may do at that moment, and it runs someone else's snippet
 * as it read when they set it up.
 */

import { and, asc, eq } from "drizzle-orm";
import { DataCrypto } from "../../crypto/data-crypto.js";
import {
  createCurrentHostDefaultsRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import { evaluateApproval } from "../../operations/approvals.js";
import { withLimits } from "../../operations/limits.js";
import type { SavedSchedule } from "../../schedule/saved-schedules.js";
import {
  extractSecretNames,
  extractSnippetInputs,
} from "../../../types/snippets/variables.js";
import type {
  ScheduleInput,
  SnippetSchedule,
} from "../../../types/snippets/schedules.js";
import type { FeatureContext, FeatureTable } from "../types.js";
import { executeOnHost, type ExecOutcome } from "./execute-routes.js";
import type { SnippetRecord, SnippetRepository } from "./repository.js";
import { getAccessibleSnippet } from "./route-helpers.js";
import { MAX_RUN_HOSTS, type RunStore } from "./runs.js";
import { scheduleTiming } from "./schedule-timing.js";
import { recordSecretUse, type SecretStore } from "./secrets.js";

export interface SnippetScheduleRow {
  id: number;
  userId: string;
  snippetId: number;
  target: string;
  repeatRule: string;
  zone: string;
  inputValues: string | null;
  timeLimit: number;
  enabled: boolean;
  pinnedContent: string;
  pinnedName: string;
  lastState: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What a run needs to know about people and hosts, apart from RBAC. */
export interface ScheduleWorld {
  user(userId: string): Promise<"ok" | "gone" | "disabled" | "locked">;
  /** The ids that have SSH turned on. */
  sshHosts(ids: number[]): Promise<number[]>;
}

export const coreWorld: ScheduleWorld = {
  async user(userId) {
    const user = await createCurrentUserRepository().findById(userId);
    if (!user) return "gone";
    if (user.disabledAt) return "disabled";
    // Saved logins of accounts not moved to the server's key yet only open
    // once the person signs in.
    return DataCrypto.canUserAccessData(userId) ? "ok" : "locked";
  },
  async sshHosts(ids) {
    if (ids.length === 0) return [];
    const rows = await createCurrentHostDefaultsRepository().listHosts({
      hostIds: ids,
    });
    return rows.filter((row) => row.enableSsh !== false).map((row) => row.id);
  },
};

export const SCHEDULE_FAILED = "snippets.schedule_failed";
const REASONS = {
  disabled: "Your account is turned off",
  locked: "Sign in to Termix once so your saved logins can be opened",
  permission: "You no longer have permission to use snippets",
  snippet: "This snippet is no longer shared with you",
  note: "This snippet is now a note, which can't be run",
  noHosts: "There is no host to run on",
  access: "You no longer have edit access to this host",
  approval: "An approval rule needs a person, so this can't run on a schedule",
};

/** The INPUT_n names a command asks for that have no value. */
export function missingInputs(
  content: string,
  values: Record<string, string>,
): string[] {
  return extractSnippetInputs(content)
    .map((input) => input.key)
    .filter((key) => !values[key]);
}

export function createSnippetSchedules(deps: {
  ctx: FeatureContext;
  table: FeatureTable<SnippetScheduleRow>;
  repo: SnippetRepository;
  secrets: SecretStore;
  runs: RunStore;
  world?: ScheduleWorld;
  execute?: typeof executeOnHost;
}) {
  const { ctx, table, repo, secrets, runs } = deps;
  const world = deps.world ?? coreWorld;
  const execute = deps.execute ?? executeOnHost;

  const saved: SavedSchedule = ctx.schedule.saved("schedule", {
    // A command that runs hours late can do harm, so it waits for next time.
    missed: "skip",
    run: ({ item, signal }) => run(Number(item), signal),
  });

  async function find(id: number): Promise<SnippetScheduleRow | null> {
    const [row] = await ctx.db
      .client()
      .select()
      .from(table)
      .where(eq(table.id, id))
      .limit(1);
    return row ?? null;
  }

  function rows(userId?: string, snippetId?: number) {
    return ctx.db
      .client()
      .select()
      .from(table)
      .where(
        and(
          userId === undefined ? undefined : eq(table.userId, userId),
          snippetId === undefined
            ? undefined
            : eq(table.snippetId, snippetId),
        ),
      )
      .orderBy(asc(table.id));
  }

  async function update(id: number, values: Partial<SnippetScheduleRow>) {
    await ctx.db.client().update(table).set(values).where(eq(table.id, id));
    await ctx.db.persist();
  }

  async function remove(id: number): Promise<void> {
    await saved.remove(String(id));
    await ctx.db.client().delete(table).where(eq(table.id, id));
    await ctx.db.persist();
  }

  /** Sets or clears the core scheduler's row to match ours. */
  async function arm(row: SnippetScheduleRow): Promise<void> {
    if (!row.enabled) return saved.remove(String(row.id));
    await saved.set(
      String(row.id),
      scheduleTiming(JSON.parse(row.repeatRule), row.zone),
    );
  }

  async function inputsOf(
    row: SnippetScheduleRow,
  ): Promise<Record<string, string>> {
    if (!row.inputValues) return {};
    const plain = await ctx.secrets.unseal(row.inputValues);
    return plain ? (JSON.parse(plain) as Record<string, string>) : {};
  }

  async function toValues(input: ScheduleInput) {
    return {
      target: JSON.stringify(input.target),
      repeatRule: JSON.stringify(input.repeat),
      zone: input.zone,
      inputValues: Object.keys(input.inputValues).length
        ? await ctx.secrets.seal(JSON.stringify(input.inputValues))
        : null,
      timeLimit: input.timeLimitMinutes,
      enabled: input.enabled,
      updatedAt: new Date().toISOString(),
    };
  }

  async function view(row: SnippetScheduleRow): Promise<SnippetSchedule> {
    const snippet = await repo.findById(row.snippetId);
    const state = await saved.get(String(row.id));
    return {
      id: row.id,
      snippetId: row.snippetId,
      target: JSON.parse(row.target),
      repeat: JSON.parse(row.repeatRule),
      zone: row.zone,
      inputValues: await inputsOf(row),
      timeLimitMinutes: row.timeLimit,
      enabled: row.enabled,
      nextRunAt: row.enabled ? (state?.nextRunAt ?? null) : null,
      lastRunAt: state?.lastRunAt ?? null,
      lastState: row.lastState as SnippetSchedule["lastState"],
      lastError: row.lastError,
      newerVersion:
        !!snippet &&
        snippet.userId !== row.userId &&
        snippet.content.trim() !== row.pinnedContent.trim(),
    };
  }

  async function alert(
    row: SnippetScheduleRow,
    name: string,
    error: string | null,
  ): Promise<void> {
    const key = `snippets.schedule:${row.id}`;
    await ctx.notify
      .send({
        title: error
          ? `Scheduled snippet failed: ${name}`
          : `Scheduled snippet works again: ${name}`,
        body: error ?? undefined,
        severity: error ? "warning" : "info",
        category: SCHEDULE_FAILED,
        audience: { userId: row.userId },
        context: error ? { problemKey: key } : { resolvesKey: key },
        link: { tab: "snippets" },
      })
      .catch(() => {});
  }

  /** Alerts when a schedule starts failing and when it works again. */
  async function settle(
    row: SnippetScheduleRow,
    name: string,
    error: string | null,
  ): Promise<void> {
    const before = (await find(row.id))?.lastState;
    if (before === undefined) return;
    await update(row.id, {
      lastState: error ? "failed" : "ok",
      lastError: error,
    });
    if (error && before !== "failed") await alert(row, name, error);
    if (!error && before === "failed") await alert(row, name, null);
  }

  async function hostsFor(
    row: SnippetScheduleRow,
  ): Promise<{ id: number; name: string }[]> {
    const target = JSON.parse(row.target) as ScheduleInput["target"];
    if (target.type === "hosts") {
      return Promise.all(
        target.hostIds.map(async (id) => {
          const host = await ctx.hosts.get(id);
          return { id, name: host?.name || host?.ip || `#${id}` };
        }),
      );
    }
    const matching = (await ctx.hosts.list()).filter((host) => {
      if (target.type === "tag") {
        return String(host.tags ?? "")
          .split(",")
          .some((tag) => tag.trim() === target.tag);
      }
      const folder = host.folder ?? "";
      return (
        folder === target.folder || folder.startsWith(`${target.folder} / `)
      );
    });
    const ssh = new Set(await world.sshHosts(matching.map((host) => host.id)));
    const usable: { id: number; name: string }[] = [];
    for (const host of matching) {
      if (!ssh.has(host.id)) continue;
      if (!(await ctx.hosts.checkAccess(host.id, "edit")).hasAccess) continue;
      usable.push({ id: host.id, name: host.name || host.ip });
    }
    return usable.slice(0, MAX_RUN_HOSTS);
  }

  function refused(error: string): ExecOutcome {
    return { status: 403, body: { error } };
  }

  /** As the schedule's person. Returns why it failed, or null. */
  async function runAs(
    row: SnippetScheduleRow,
    signal: AbortSignal,
  ): Promise<{ error: string | null; reported?: boolean }> {
    const { userId } = row;
    if (!(await ctx.rbac.hasFor(userId, "view"))) {
      return { error: REASONS.permission };
    }
    const snippet = await getAccessibleSnippet(repo, row.snippetId, userId);
    if (!snippet) return { error: REASONS.snippet };
    if (snippet.isNote) return { error: REASONS.note };
    const own = (snippet as SnippetRecord).userId === userId;
    const content = own ? snippet.content : row.pinnedContent;
    const name = own ? snippet.name : row.pinnedName;

    const inputValues = await inputsOf(row);
    const missing = missingInputs(content, inputValues);
    if (missing.length > 0) {
      return { error: `These inputs have no value: ${missing.join(", ")}` };
    }

    let secretValues: Record<string, string> = {};
    const names = extractSecretNames(content);
    if (names.length > 0) {
      try {
        secretValues = await secrets.resolve(userId, names);
      } catch (error) {
        await recordSecretUse(ctx, undefined, names, snippet.id, false);
        return { error: error instanceof Error ? error.message : "" };
      }
      await recordSecretUse(ctx, undefined, names, snippet.id, true);
    }

    const hosts = await hostsFor(row);
    if (hosts.length === 0) return { error: REASONS.noHosts };

    const runHost = async (hostId: number): Promise<ExecOutcome> => {
      if (!(await ctx.hosts.checkAccess(hostId, "edit")).hasAccess) {
        return refused(REASONS.access);
      }
      const host = await ctx.hosts.get(hostId);
      const approval = await evaluateApproval({
        actionId: "snippets.run",
        pluginId: "snippets",
        risk: "change",
        effectiveRisk: "change",
        origin: { kind: "plugin", pluginId: "snippets", via: "automation" },
        userId,
        hostId,
        hostTags: String(host?.tags ?? "")
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      });
      if (approval.decision !== "allow") {
        return refused(approval.reason || REASONS.approval);
      }
      return withLimits({ hostId }, () =>
        execute(ctx, userId, content, hostId, inputValues, secretValues, {
          timeoutMs: row.timeLimit * 60_000,
          signal,
        }),
      );
    };

    const { run, done } = runs.start(ctx, {
      userId,
      snippet: { id: snippet.id, name, content },
      hosts,
      inputValues,
      secretValues,
      scheduleId: row.id,
      runHost,
    });
    await done;
    // Stopped by hand: not a failure, and not proof that it works.
    if (run.state === "stopped" || signal.aborted) {
      return { error: row.lastError, reported: true };
    }
    const failed = run.hosts.filter((host) => host.state === "failed");
    if (failed.length === 0) return { error: null, reported: false };
    const first = failed[0];
    const why =
      first.error?.trim().slice(0, 500) ||
      `Exit code ${first.exitCode ?? "unknown"}`;
    const more = failed.length > 1 ? ` (and ${failed.length - 1} more)` : "";
    await settle(row, name, `${first.hostName}: ${why}${more}`);
    return { error: null, reported: true };
  }

  async function run(id: number, signal: AbortSignal): Promise<void> {
    const row = await find(id);
    if (!row?.enabled) return saved.remove(String(id));
    const snippet = await repo.findById(row.snippetId);
    const state = await world.user(row.userId);
    if (state === "gone") return remove(id);
    if (!snippet) {
      await remove(id);
      await alert(
        row,
        row.pinnedName,
        "The snippet was deleted, so its schedule was removed",
      );
      return;
    }

    let outcome: { error: string | null; reported?: boolean };
    try {
      outcome =
        state === "ok"
          ? await ctx.asUser(row.userId, () => runAs(row, signal))
          : { error: REASONS[state] };
    } catch (error) {
      ctx.log.error("A scheduled snippet could not run", error);
      outcome = { error: "The run could not start. See the server log" };
    }
    if (outcome.reported) return;
    const name =
      snippet.userId === row.userId ? snippet.name : row.pinnedName;
    if (outcome.error) {
      runs.fail(row.userId, { id: snippet.id, name }, row.id, outcome.error);
    }
    await settle(row, name, outcome.error);
  }

  return {
    find,
    rows,
    view,
    run,
    remove,

    async create(
      userId: string,
      input: ScheduleInput,
      snippet: { content: string; name: string },
    ): Promise<SnippetScheduleRow> {
      const before = new Set((await rows(userId)).map((row) => row.id));
      await ctx.db
        .client()
        .insert(table)
        .values({
          ...(await toValues(input)),
          userId,
          snippetId: input.snippetId,
          pinnedContent: snippet.content,
          pinnedName: snippet.name,
          createdAt: new Date().toISOString(),
        });
      await ctx.db.persist();
      // Read back without RETURNING, which MySQL lacks.
      const row = (await rows(userId)).find((r) => !before.has(r.id))!;
      await arm(row);
      return row;
    },

    /** The pinned command stays; useLatest is the only way it moves. */
    async change(
      row: SnippetScheduleRow,
      input: ScheduleInput,
    ): Promise<SnippetScheduleRow> {
      await update(row.id, await toValues(input));
      const next = (await find(row.id))!;
      await arm(next);
      return next;
    },

    async useLatest(
      row: SnippetScheduleRow,
      snippet: { content: string; name: string },
    ): Promise<SnippetScheduleRow> {
      await update(row.id, {
        pinnedContent: snippet.content,
        pinnedName: snippet.name,
        updatedAt: new Date().toISOString(),
      });
      return (await find(row.id))!;
    },

    /** Puts back any schedule the core scheduler has no row for. */
    async restore(): Promise<void> {
      for (const row of await rows()) {
        await arm(row).catch((error) =>
          ctx.log.warn(
            `A snippet schedule could not be set: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    },

    async removeAll(userId: string): Promise<void> {
      for (const row of await rows(userId)) await remove(row.id);
    },
  };
}

export type SnippetSchedules = ReturnType<typeof createSnippetSchedules>;
