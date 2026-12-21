import { provideHostStatus } from "../../plugins/host-status-provider.js";
import type { FeatureContext } from "../types.js";
import { createStatusDeps } from "./deps.js";
import { registerOperations } from "./operations.js";
import { registerRoutes } from "./routes.js";
import { HostStatusService, normalizeInterval } from "./status-service.js";

export async function start(ctx: FeatureContext): Promise<void> {
  const { deps, setInterval } = createStatusDeps(ctx);
  setInterval(normalizeInterval(await ctx.settings.get("intervalSeconds")));

  const service = new HostStatusService(deps);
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

  registerRoutes(ctx.http.router(), ctx, service);
}
