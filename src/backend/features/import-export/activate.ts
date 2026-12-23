import type { FeatureContext } from "../types.js";
import { registerRoutes } from "./routes.js";
import { registerOperations } from "./operations.js";
import { createBackups, registerBackupRoutes } from "./s3-backup.js";

export async function activate(ctx: FeatureContext) {
  const router = ctx.http.router();
  registerRoutes(router, ctx);
  registerOperations(ctx);
  const backups = createBackups(ctx);
  registerBackupRoutes(router, ctx, backups);
  await backups.restoreSchedules();
}
