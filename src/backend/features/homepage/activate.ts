import type { FeatureContext } from "../types.js";
import { mapLayoutItemIds } from "./layout-item-ids.js";
import {
  homepageItems,
  homepageLayouts,
  dashboardServiceLinks,
  recentActivity,
} from "./tables.js";
import { createActivityProvider, type ActivityRow } from "./activity.js";
import {
  createHomepageRepository,
  type HomepageItemRecord,
  type HomepageLayoutRecord,
  type ServiceLinkRecord,
} from "./repository.js";
import { registerHomepageRoutes } from "./routes.js";
import { registerOutboundRoutes } from "./outbound-routes.js";
import { createHomepageItemsService } from "./services.js";

export async function activate(ctx: FeatureContext) {
  const items = ctx.db.define<HomepageItemRecord>(homepageItems);
  const layouts = ctx.db.define<HomepageLayoutRecord>(homepageLayouts);
  const serviceLinks = ctx.db.define<ServiceLinkRecord>(dashboardServiceLinks);
  const repo = createHomepageRepository(ctx.db, {
    items,
    layouts,
    serviceLinks,
  });

  const router = ctx.http.router();
  registerHomepageRoutes(router, repo, ctx);
  registerOutboundRoutes(router, ctx);

  ctx.sync.registerEntity(
    {
      type: "homepageItems",
      table: items,
      order: 80,
      // A tile inside a folder points at the folder's row.
      references: [
        {
          field: "folderId",
          syncField: "folderSyncId",
          entityType: "homepageItems",
        },
      ],
    },
    { matchUnsynced: ["typeId", "title", "config"] },
  );
  ctx.sync.registerEntity(
    {
      type: "dashboardServiceLinks",
      table: serviceLinks,
      order: 70,
    },
    { matchUnsynced: ["label", "url"] },
  );

  ctx.sync.registerEntity({
    type: "homepageLayouts",
    table: layouts,
    order: 81,
    singleton: true,
    serialize: async (row, resolveSyncId) => ({
      ...row,
      layout: await mapLayoutItemIds(row.layout as string, async (id) =>
        typeof id === "number" && Number.isInteger(id)
          ? resolveSyncId("homepageItems", id)
          : null,
      ),
    }),
    deserialize: async (row, resolveId) => ({
      ...row,
      layout: await mapLayoutItemIds(row.layout as string, async (id) =>
        typeof id === "string" ? resolveId("homepageItems", id) : null,
      ),
    }),
  });

  // Core checks host access, then stores through this.
  const activity = ctx.db.define<ActivityRow>(recentActivity);
  ctx.hosts.activity.provide(
    createActivityProvider(ctx.db, activity, (message, error) =>
      ctx.log.error(message, error),
    ),
  );

  ctx.services.provide("homepage.items", createHomepageItemsService(ctx, repo));

  ctx.log.info("Homepage routes mounted at /plugin-api/homepage");
}
