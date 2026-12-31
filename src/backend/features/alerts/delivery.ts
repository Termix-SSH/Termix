/**
 * Gets a stored alert to its channels: now, later or in a summary (see
 * routing.ts), then repeats it until someone reads it.
 */

import {
  matchesCategory,
  severityRank,
  type AlertItem,
  type DeliveryResult,
} from "../../../types/alerts/types.js";
import { outagePlanned } from "../../hosts/maintenance.js";
import { createHeldRelease, groupBy, runEach } from "./delivery-held.js";
import { createSender, type DeliveryDeps } from "./delivery-send.js";
import { advanceFollowup, followupStep, routeAlert } from "./routing.js";
import type { FollowupRow } from "./timed-repository.js";

export type { DeliveryDeps };

export function hostIdOf(
  context: Record<string, unknown> | null | undefined,
): number | null {
  const hostId = Number(context?.hostId);
  return Number.isInteger(hostId) && hostId > 0 ? hostId : null;
}

export function createDelivery(deps: DeliveryDeps) {
  const { repository, timed, maintenance } = deps;
  const clock = deps.now ?? Date.now;
  const sender = createSender(deps);
  const { enabledChannels, send } = sender;

  async function muted(item: AlertItem): Promise<boolean> {
    const hostId = hostIdOf(item.context);
    if (hostId === null) return false;
    return (
      outagePlanned(hostId, clock()) ||
      !!(await maintenance.mutedBy(hostId, clock()))
    );
  }

  async function rulesFor(userId: string, alerts: AlertItem[]) {
    return (await repository.listRules(userId)).filter(
      (rule) =>
        rule.enabled &&
        alerts.some(
          (alert) =>
            severityRank(alert.severity) >= severityRank(rule.minSeverity) &&
            matchesCategory(rule.match, alert.category),
        ),
    );
  }

  /**
   * A new alert, or one let out of a maintenance window. `channelIds` are the
   * ones the sender named on top of the user's rules. A recovery is given the
   * `problem` it ends, and goes where that went.
   */
  async function route(
    userId: string,
    item: AlertItem,
    channelIds: number[],
    problem?: AlertItem | null,
  ): Promise<DeliveryResult[]> {
    const rules = await rulesFor(userId, problem ? [item, problem] : [item]);
    const channels = await enabledChannels(userId, [
      ...channelIds,
      ...rules.flatMap((r) => r.channelIds),
      ...(problem?.deliveries ?? []).map((sent) => sent.channelId),
    ]);
    const now = clock();
    const plan = routeAlert({
      now,
      step: "new",
      severity: problem?.severity ?? item.severity,
      muted: !!item.muted,
      channels,
      // Nobody needs reminding that something is fine again.
      rules: typeof item.context?.resolvesKey === "string" ? [] : rules,
    });
    if (plan.muted) {
      await timed.hold(userId, item.id, "maintenance", [null, ...channelIds]);
      return [];
    }
    await timed.hold(userId, item.id, "quiet", plan.quiet);
    await timed.hold(userId, item.id, "summary", plan.summary);
    for (const followup of plan.followups) {
      await timed.addFollowup(
        userId,
        item.id,
        followup,
        now + followup.everyMinutes * 60_000,
      );
    }
    const link = plan.followups.length
      ? await deps.readLink(userId, item.id)
      : null;
    return send(
      userId,
      item,
      channels.filter((c) => plan.send.includes(c.id)),
      { link },
    );
  }

  async function followUp(followup: FollowupRow): Promise<void> {
    const { userId, itemId } = followup;
    const item = await repository.getItem(userId, itemId);
    const step = followupStep(followup);
    if (
      !step ||
      !item ||
      item.readAt ||
      (await repository.isResolved(userId, itemId))
    ) {
      return timed.dropFollowup(followup.id);
    }
    const channels = await enabledChannels(
      userId,
      step === "repeat"
        ? followup.channelIds
        : [followup.escalateChannelId as number],
    );
    const now = clock();
    const plan = routeAlert({
      now,
      step,
      severity: item.severity,
      muted: await muted(item),
      channels,
    });
    const { send: ids, next } = advanceFollowup(followup, plan, now);
    // Saved first, so a restart can't send the same repeat twice.
    if (next) await timed.updateFollowup(followup.id, next);
    else await timed.dropFollowup(followup.id);
    await send(
      userId,
      item,
      channels.filter((c) => ids.includes(c.id)),
      {
        link: await deps.readLink(userId, itemId),
        title: `Unread: ${item.title}`,
      },
    );
  }

  const held = createHeldRelease(deps, sender, { muted, route });

  let running: Promise<void> | null = null;

  async function work(): Promise<void> {
    await runEach(
      groupBy(await timed.listHeld("maintenance"), (row) => row.itemId),
      held.releaseMaintenance,
      deps.onError,
    );
    await runEach(
      groupBy(await timed.listHeld("quiet"), (row) => row.channelId),
      held.releaseQuiet,
      deps.onError,
    );
    await held.summaries();
    await held.retries();
    await runEach(await timed.dueFollowups(clock()), followUp, deps.onError);
  }

  return {
    route,
    /** Lets out whatever is due. Called every minute. */
    tick(): Promise<void> {
      running ??= work().finally(() => {
        running = null;
      });
      return running;
    },
  };
}

export type Delivery = ReturnType<typeof createDelivery>;
