import type { Express } from "express";
import type { FeatureContext } from "../../types.js";
import { HostTasks } from "../tasks.js";
import { registerBrowseRoutes } from "./browse-routes.js";
import { registerChangeRoutes } from "./change-routes.js";
import { registerConnectRoutes } from "./connect-routes.js";
import { registerContentRoutes } from "./content-routes.js";
import { registerDownloadRoutes } from "./download-routes.js";
import { RemoteSessions, type RemoteRoutes } from "./sessions.js";
import type { RemoteProtocol, SessionProtocol } from "./types.js";
import { registerUploadRoute } from "./upload-routes.js";

/**
 * The File Manager routes for a protocol other than SFTP, under /<id>/. They
 * answer like the SFTP routes, so the browser only changes the prefix.
 */
export function registerRemoteRoutes<S>(
  app: Express,
  ctx: FeatureContext,
  protocol: RemoteProtocol<S> | SessionProtocol,
  tasks: HostTasks = new HostTasks(),
): void {
  const routes: RemoteRoutes = {
    app,
    ctx,
    at: (path) => `/${protocol.id}${path}`,
    label: protocol.label,
    sessions: new RemoteSessions(ctx, protocol.label),
    tasks,
  };
  registerConnectRoutes(routes, protocol);
  registerBrowseRoutes(routes);
  registerContentRoutes(routes);
  registerChangeRoutes(routes);
  registerDownloadRoutes(routes);
  registerUploadRoute(routes);
}
