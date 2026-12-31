import { provideHostStatus } from "../../plugins/host-status-provider.js";
import type { FeatureContext } from "../types.js";
import { ALERT_TICK_MS, StatusAlerter } from "./alerts.js";
import { createStatusDeps } from "./deps.js";
import { StatusHistory } from "./history.js";
import { registerHistoryRoutes } from "./history-routes.js";
import { registerOperations } from "./operations.js";
import { registerRoutes } from "./routes.js";
import { HostStatusService, normalizeInterval } from "./status-service.js";

export async function start(ctx: FeatureContext): Promise<void> {
  const alerter: StatusAlerter = new StatusAlerter(ctx, (owner) =>
    service.checkedFor(owner),
  );
  const { deps, setInterval } = createStatusDeps(ctx, () => alerter);
  setInterval(normalizeInterval(await ctx.settings.get("intervalSeconds")));

  const history = new StatusHistory(ctx);
  const service = new HostStatusService({
    ...deps,
    record: (hostId, state) => {
      history.record(hostId, state);
      if (state === "paused") void alerter.forget(hostId);
    },
    remember: (userId, hostIds) => history.remember(userId, hostIds),
  });
  const remove = provideHostStatus(ctx.id, {
    start: () => service.start(),
    stop: () => service.stop(),
    get: (hostId) => service.get(hostId),
    statusesFor: (userId, requested) =>
      service.statusesFor(userId, requested ? [...requested] : null),
    refresh: (userId) => service.refresh(userId),
    check: (hostId) => service.check(hostId),
    reportLogin: (hostId, outcome) => service.reportLogin(hostId, outcome),
    registerPort: (type, resolve) => service.registerPort(type, resolve),
    getIntervalSeconds: () => service.getIntervalSeconds(),
    setIntervalSeconds: (seconds) => service.setIntervalSeconds(seconds),
  });
  ctx.disposables.add(remove, "host status provider");
  registerOperations(ctx, service);

  // Changing the setting in the admin screen re-times running checks.
  ctx.settings.onChange("intervalSeconds", (value) => {
    setInterval(normalizeInterval(value));
    service.retimeAll();
  });

  ctx.events.on("host.deleted", (payload) => {
    const { hostId } = payload as { hostId?: number };
    if (!hostId) return;
    history.forget(hostId);
    void alerter.forget(hostId);
  });
  const router = ctx.http.router();
  registerRoutes(router, ctx, service);
  registerHistoryRoutes(router, ctx, history);
  await alerter.load();
  ctx.schedule.every(ALERT_TICK_MS, () => alerter.tick());
  await history.start((users) => service.resume(users));
}
