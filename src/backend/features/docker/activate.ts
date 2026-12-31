import { createLogger } from "../shared/logger.js";
import { createDockerFilesService } from "./files/service.js";
import { createDockerSessions } from "./sessions.js";
import { registerRoutes } from "./routes.js";
import { registerConsole } from "./console.js";
import { registerServices } from "./services.js";
import {
  containerProblems,
  readContainerOutput,
  registerSummary,
  registerTree,
} from "./summary.js";
import { startHostAlerts } from "../shared/host-alerts.js";
import { forgetWhoItWas } from "../shared/forget-account.js";
import { registerOperations } from "./operations.js";
import { normalizeImportedHost } from "./host-settings.js";
import type { FeatureContext } from "../types.js";

export type {
  DockerEvent,
  DockerEventsV1,
  DockerServiceV1,
} from "./services.js";

export async function activate(ctx: FeatureContext) {
  const log = createLogger(ctx.log);
  const sessions = createDockerSessions(ctx.schedule, log);
  ctx.disposables.add(() => sessions.closeAll());

  const router = ctx.http.router();
  registerRoutes(router, { ctx, sessions, log });
  registerSummary(router, ctx);
  registerTree(router, ctx);
  registerConsole(ctx, log);
  registerServices(ctx, log);
  ctx.services.provide("docker.files", createDockerFilesService(ctx, sessions));
  registerOperations(ctx, sessions);
  startHostAlerts({
    ctx,
    setting: "alertProblems",
    category: "docker.container_problem",
    tab: "docker",
    probe: async (hostId) =>
      containerProblems(await readContainerOutput(ctx, hostId)).map((p) => ({
        key: `${p.name}:${p.kind}`,
        title: `Container ${p.name} is ${p.kind}`,
        body: `${p.name} is ${p.kind}`,
        severity: p.kind === "unhealthy" ? "warning" : "critical",
      })),
  });
  ctx.registry.provide("docker.hostImportNormalizer", normalizeImportedHost);

  forgetWhoItWas(ctx, [
    { table: "p_docker_file_versions", column: "saved_by", nobody: null },
    { table: "p_docker_git_stacks", column: "user_id", nobody: "" },
  ]);

  ctx.log.info(
    "Docker mounted at /plugin-api/docker and /plugin-ws/docker/console",
  );
}
