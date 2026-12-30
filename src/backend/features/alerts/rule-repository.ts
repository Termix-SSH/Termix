import { and, eq } from "drizzle-orm";
import type { AlertRule } from "../../../types/alerts/types.js";
import { insertId } from "../shared/insert-id.js";
import type { FeatureDatabase } from "../types.js";
import { toRule, type DismissedRow, type RuleRow } from "./repository-rows.js";
import { dismissed as dismissedDef, rules as rulesDef } from "./tables.js";

/** Who gets what, and the announcements a person closed. */
export function ruleRepository(db: FeatureDatabase) {
  const rules = db.define<RuleRow>(rulesDef);
  const dismissed = db.define<DismissedRow>(dismissedDef);

  const methods = {
    async listRules(userId: string): Promise<AlertRule[]> {
      const drizzle = db.client();
      const rows = await drizzle
        .select()
        .from(rules)
        .where(eq(rules.userId, userId))
        .orderBy(rules.id);
      return rows.map(toRule);
    },

    async createRule(
      userId: string,
      input: Omit<AlertRule, "id">,
    ): Promise<number> {
      const id = await insertId(db, rules, {
        userId,
        name: input.name,
        pattern: input.match,
        minSeverity: input.minSeverity,
        channelIds: JSON.stringify(input.channelIds),
        enabled: input.enabled,
        createdAt: new Date().toISOString(),
        repeatMinutes: input.repeatMinutes,
        repeatCount: input.repeatCount,
        escalateChannelId: input.escalateChannelId,
      });
      return id;
    },

    async updateRule(
      userId: string,
      id: number,
      input: Omit<AlertRule, "id">,
    ): Promise<boolean> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select({ id: rules.id })
        .from(rules)
        .where(and(eq(rules.id, id), eq(rules.userId, userId)));
      if (!row) return false;
      await drizzle
        .update(rules)
        .set({
          name: input.name,
          pattern: input.match,
          minSeverity: input.minSeverity,
          channelIds: JSON.stringify(input.channelIds),
          enabled: input.enabled,
          repeatMinutes: input.repeatMinutes,
          repeatCount: input.repeatCount,
          escalateChannelId: input.escalateChannelId,
        })
        .where(and(eq(rules.id, id), eq(rules.userId, userId)));
      return true;
    },

    async deleteRule(userId: string, id: number): Promise<boolean> {
      const drizzle = db.client();
      const [row] = await drizzle
        .select({ id: rules.id })
        .from(rules)
        .where(and(eq(rules.id, id), eq(rules.userId, userId)));
      if (!row) return false;
      await drizzle
        .delete(rules)
        .where(and(eq(rules.id, id), eq(rules.userId, userId)));
      return true;
    },

    async dismissedIds(userId: string): Promise<Set<string>> {
      const drizzle = db.client();
      const rows = await drizzle
        .select({ alertId: dismissed.alertId })
        .from(dismissed)
        .where(eq(dismissed.userId, userId));
      return new Set(rows.map((row) => String(row.alertId)));
    },

    async dismiss(userId: string, alertId: string): Promise<void> {
      if ((await methods.dismissedIds(userId)).has(alertId)) return;
      const drizzle = db.client();
      await drizzle.insert(dismissed).values({
        userId,
        alertId,
        dismissedAt: new Date().toISOString(),
      });
    },
  };
  return methods;
}
