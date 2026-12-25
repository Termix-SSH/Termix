import type { FeatureContext } from "../types.js";
import { registerRoutes } from "./routes.js";
import { registerOperations } from "./operations.js";
import { createBackups, registerBackupRoutes } from "./s3-backup.js";

export async function activate(ctx: FeatureContext) {
  // Files from other apps are sent as text, often more than the 2 MB default.
  const router = ctx.http.router({ bodyLimit: "32mb" });
  registerRoutes(router, ctx);
  registerOperations(ctx);
  const backups = createBackups(ctx);
  registerBackupRoutes(router, ctx, backups);
  await backups.restoreSchedules();
}
