import { pluginEvents, TOPICS } from "../../plugins/events.js";
import { getSetting } from "../../plugins/settings.js";
import { onAccessChanged } from "../../rbac/access-changed.js";
import { onAccountDeleted } from "../shared/forget-account.js";
import type { FeatureContext } from "../types.js";
import { createShareAudit } from "./audit.js";
import { createRepository, type ShareRow } from "./repository.js";
import { registerRoutes } from "./routes.js";
import { createVisits, setRunningVisits, type Viewer } from "./visits.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export async function start(ctx: FeatureContext): Promise<void> {
  // An admin who had sharing off, or never had it, turns it on themselves.
  if (await ctx.pluginWasOff.get()) {
    await ctx.settings.set("globallyEnabled", false);
    await ctx.pluginWasOff.clear();
  }

  const repository = createRepository(ctx);
  await repository.hashStoredTokens();
  await repository.dropOld();

  const enabled = async () =>
    (await ctx.settings.get<boolean>("globallyEnabled")) !== false;
  const hostAllows = async (hostId: number) =>
    (await enabled()) &&
    (await repository.hostExists(hostId)) &&
    (await getSetting(
      ctx.manifest,
      "host",
      String(hostId),
      "allowSessionSharing",
    )) !== false;
  // A disabled account holds no permissions, so this covers that too.
  const allowed = async (share: ShareRow, viewer: Viewer) =>
    (await hostAllows(share.hostId)) &&
    (await ctx.permissions.has(share.ownerUserId, "use")) &&
    (!viewer.userId || (await ctx.permissions.has(viewer.userId, "use")));

  const audit = createShareAudit(ctx.log);
  const visits = createVisits({
    repository,
    allowed,
    onJoin: (share, viewer) => audit("joined", share, viewer),
    log: ctx.log,
  });
  setRunningVisits(visits);
  ctx.disposables.add(() => {
    setRunningVisits(null);
    visits.closeAll();
  }, "shared sessions");
  ctx.settings.onChange("globallyEnabled", (value) => {
    if (value === false) visits.closeAll();
  });

  // A changed account, role or host can end what someone is watching.
  ctx.disposables.add(onAccessChanged(visits.recheck), "share access");
  for (const topic of [TOPICS.hostUpdated, TOPICS.hostDeleted]) {
    ctx.disposables.add(pluginEvents.on(topic, visits.recheck), "share hosts");
  }
  onAccountDeleted(ctx, async (userId) => {
    await repository.forgetUser(userId);
    visits.recheck();
  });
  ctx.schedule.every(DAY_MS, () => repository.dropOld(), {
    id: "old-shares",
  });

  registerRoutes(
    ctx.http.router({ public: ["/resolve/:linkToken"], publicRateLimit: 60 }),
    ctx,
    { repository, visits, enabled, hostAllows, allowed, audit },
  );
}
