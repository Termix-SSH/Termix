import { and, eq, gt, inArray } from "drizzle-orm";
import { userOpenTabs } from "../db/schema.js";
import type { DatabaseContext } from "./database-context.js";
import { rowsAffected } from "./mutation-result.js";

type OpenTabRecord = typeof userOpenTabs.$inferSelect;
type NewOpenTabRecord = typeof userOpenTabs.$inferInsert;
type OpenTabUpdate = Partial<
  Pick<
    NewOpenTabRecord,
    "hostId" | "label" | "tabOrder" | "backendSessionId" | "tabGroup"
  >
>;

type OpenTabUpsertInput = Pick<
  NewOpenTabRecord,
  "id" | "tabType" | "label" | "tabOrder"
> & {
  hostId?: number | null;
  backendSessionId?: string | null;
  tabGroup?: string | null;
};

// Tab ids come from the client and one-of-a-kind tabs use their type as the
// id, so the stored id is scoped to the user. Rows saved before that keep
// their plain id and still match.
const storedId = (userId: string, id: string) => `${userId}/${id}`;
const plainId = (userId: string, id: string) =>
  id.startsWith(`${userId}/`) ? id.slice(userId.length + 1) : id;
const idMatches = (userId: string, id: string) =>
  and(
    inArray(userOpenTabs.id, [storedId(userId, id), id]),
    eq(userOpenTabs.userId, userId),
  );
const withPlainId = (row: OpenTabRecord): OpenTabRecord => ({
  ...row,
  id: plainId(row.userId, row.id),
});

export class OpenTabRepository {
  constructor(
    private readonly context: DatabaseContext,
    private readonly onWrite?: () => void | Promise<void>,
  ) {}

  async listRecentForUser(
    userId: string,
    updatedAfter: string,
  ): Promise<OpenTabRecord[]> {
    const rows = await this.context.drizzle
      .select()
      .from(userOpenTabs)
      .where(
        and(
          eq(userOpenTabs.userId, userId),
          gt(userOpenTabs.updatedAt, updatedAfter),
        ),
      )
      .orderBy(userOpenTabs.tabOrder);
    return rows.map(withPlainId);
  }

  async upsertForUser(
    userId: string,
    input: OpenTabUpsertInput,
    updatedAt = new Date().toISOString(),
  ): Promise<void> {
    const existing = await this.findByIdForUser(userId, input.id);
    if (existing) {
      await this.context.drizzle
        .update(userOpenTabs)
        .set({
          tabType: input.tabType,
          hostId: input.hostId ?? null,
          label: input.label,
          tabOrder: input.tabOrder,
          backendSessionId:
            input.backendSessionId !== undefined
              ? input.backendSessionId
              : existing.backendSessionId,
          tabGroup:
            input.tabGroup !== undefined ? input.tabGroup : existing.tabGroup,
          updatedAt,
        })
        .where(eq(userOpenTabs.id, existing.id));
      await this.afterWrite();
      return;
    }

    await this.context.drizzle.insert(userOpenTabs).values({
      id: storedId(userId, input.id),
      userId,
      tabType: input.tabType,
      hostId: input.hostId ?? null,
      label: input.label,
      tabOrder: input.tabOrder,
      backendSessionId: input.backendSessionId ?? null,
      tabGroup: input.tabGroup ?? null,
      updatedAt,
    });
    await this.afterWrite();
  }

  async replaceForUser(
    userId: string,
    tabs: OpenTabUpsertInput[],
    updatedAt = new Date().toISOString(),
  ): Promise<void> {
    await this.context.drizzle
      .delete(userOpenTabs)
      .where(eq(userOpenTabs.userId, userId));

    if (tabs.length > 0) {
      await this.context.drizzle.insert(userOpenTabs).values(
        tabs.map((tab) => ({
          id: storedId(userId, tab.id),
          userId,
          tabType: tab.tabType,
          hostId: tab.hostId ?? null,
          label: tab.label,
          tabOrder: tab.tabOrder,
          backendSessionId: tab.backendSessionId ?? null,
          tabGroup: tab.tabGroup ?? null,
          updatedAt,
        })),
      );
    }

    await this.afterWrite();
  }

  async updateForUser(
    userId: string,
    id: string,
    update: OpenTabUpdate,
    updatedAt = new Date().toISOString(),
  ): Promise<boolean> {
    // Named one by one: the owner and type of a tab never change.
    const { hostId, label, tabOrder, backendSessionId, tabGroup } = update;
    const result = await this.context.drizzle
      .update(userOpenTabs)
      .set({ hostId, label, tabOrder, backendSessionId, tabGroup, updatedAt })
      .where(idMatches(userId, id));

    if (rowsAffected(result) > 0) {
      await this.afterWrite();
    }

    return rowsAffected(result) > 0;
  }

  async deleteForUser(userId: string, id: string): Promise<number> {
    const result = await this.context.drizzle
      .delete(userOpenTabs)
      .where(idMatches(userId, id));

    if (rowsAffected(result) > 0) {
      await this.afterWrite();
    }

    return rowsAffected(result);
  }

  async deleteByUserId(userId: string): Promise<number> {
    const result = await this.context.drizzle
      .delete(userOpenTabs)
      .where(eq(userOpenTabs.userId, userId));

    if (rowsAffected(result) > 0) {
      await this.afterWrite();
    }

    return rowsAffected(result);
  }

  private async findByIdForUser(
    userId: string,
    id: string,
  ): Promise<OpenTabRecord | null> {
    const rows = await this.context.drizzle
      .select()
      .from(userOpenTabs)
      .where(idMatches(userId, id))
      .limit(1);

    return rows[0] ?? null;
  }

  private async afterWrite(): Promise<void> {
    await this.onWrite?.();
  }
}
