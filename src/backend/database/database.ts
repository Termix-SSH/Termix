import express from "express";
import http from "http";
import https from "https";
import { allowLongRequests } from "../http/long-requests.js";
import cookieParser from "cookie-parser";
import userRoutes from "../users/routes/users.js";
import hostRoutes from "../hosts/routes/host.js";
import credentialsRoutes from "../credentials/routes/credentials.js";
import sshAuthRoutes from "../hosts/routes/ssh-auth-routes.js";
import rbacRoutes from "../rbac/routes/rbac.js";
import openTabsRoutes from "../preferences/open-tabs.js";
import userPreferencesRoutes from "../preferences/user-preferences.js";
import lookRoutes from "../preferences/look.js";
import hostSidebarPreferencesRoutes from "../preferences/host-sidebar-preferences.js";
import credentialSidebarPreferencesRoutes from "../preferences/credential-sidebar-preferences.js";
import uiPreferencesRoutes from "../preferences/ui-preferences.js";
import { registerAuditLogRoutes } from "../audit/audit-log-routes.js";
import { syncForwarder } from "../sync/provider.js";
import { syncChangeWatcher } from "../sync/server/change-watcher.js";
import dashboardRoutes from "../server/dashboard-routes.js";
import operationsRoutes from "../operations/operations-routes.js";
import { eventsRouter, jobsRouter } from "../jobs/jobs-routes.js";
import diagnosticsRoutes from "../diagnostics/routes.js";
import {
  mountPluginApi,
  mountPluginLegacyPaths,
} from "../plugins/routes/plugin-api-routes.js";
import { attachPluginWebSockets } from "../plugins/ws.js";
import { registerSshRelay } from "../hosts/ssh-relay.js";
import pluginRoutes from "../plugins/routes/plugins.js";
import pluginCoreRoutes from "../plugins/routes/plugin-core-routes.js";
import frameRegistrationRoutes from "../plugins/routes/frame-registrations.js";
import { createPluginAssetsRouter } from "../plugins/assets.js";
import { getPluginRuntime } from "../plugins/index.js";
import { createCorsMiddleware } from "../http/cors-config.js";
import { embeddedHostGuard, isEmbeddedBackend } from "../http/embedded-host.js";
import { createCompressionMiddleware } from "../http/compression-config.js";
import fs from "fs";
import "dotenv/config";
import { databaseLogger } from "../logging/logger.js";
import { AuthManager } from "../auth/auth-manager.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { configureDirectHttps, getTlsConfig } from "../tls/tls-service.js";
import { allowedAddressesGuard } from "../http/allowed-addresses.js";
import { httpsPolicyMiddleware } from "../tls/https-policy.js";
import { isBuiltInFeatureId } from "../features/list.js";
import {
  pluginFrameCsp,
  securityHeadersMiddleware,
} from "../http/security-headers.js";
import {
  findFrameRuntimeDir,
  frameAncestors,
  frameImportMapHash,
  framePage,
} from "../http/frame-runtime.js";
import { getRequestBaseUrl } from "../http/request-origin.js";
import { normalizeCookiesMiddleware } from "../auth/session-cookie.js";
import { finalErrorHandler } from "../http/error-handler.js";
import { registerEncryptionRoutes } from "../crypto/encryption-routes.js";
import { CORE_RATE_LIMITS, rateLimitMiddleware } from "../http/rate-limit.js";

import {
  registerExportPreviewRoute,
  registerExportRoute,
} from "./export-routes.js";
import { registerImportRoute, uploadsDir } from "./import-routes.js";
import {
  registerMigrationRoutes,
  registerRestoreRoute,
  registerDiskSpaceRoute,
} from "./maintenance-routes.js";
import {
  registerHealthRoutes,
  startDraining,
} from "../server/health-routes.js";
import { serveFrontend } from "../server/frontend.js";
import { registerServerBackupRoutes } from "../server-backup/routes.js";
import { registerVersionRoutes } from "../updates/version-routes.js";
import { countRequests, registerMetricsRoute } from "../metrics/routes.js";

const app = express();
app.disable("x-powered-by");

app.set("trust proxy", "loopback");
app.use(embeddedHostGuard);
app.use(httpsPolicyMiddleware);
app.use(securityHeadersMiddleware(isBuiltInFeatureId));
// Before anything that answers, so refusals are counted too.
app.use(countRequests());

const authManager = AuthManager.getInstance();
const authenticateJWT = authManager.createAuthMiddleware();
const requireAdmin = authManager.createAdminMiddleware();
app.use(createCompressionMiddleware());
app.use(createCorsMiddleware());
app.use(allowedAddressesGuard);

// Skipped for /plugin-api: a plugin router brings its own parsers with its own
// limit (see plugins/http.ts), and parsing here first would consume the body
// and silently cap every plugin at this limit instead.
const coreJsonParser = express.json({ limit: "2mb" });
const coreUrlencodedParser = express.urlencoded({
  limit: "2mb",
  extended: true,
});

app.use((req, res, next) => {
  if (req.path.startsWith("/plugin-api/")) return next();
  coreJsonParser(req, res, next);
});
app.use((req, res, next) => {
  if (req.path.startsWith("/plugin-api/")) return next();
  coreUrlencodedParser(req, res, next);
});
// Express 5 leaves req.body undefined with no body, so handlers that
// destructure it would throw a 500 instead of answering 400.
app.use((req, _res, next) => {
  if (!req.path.startsWith("/plugin-api/")) req.body ??= {};
  next();
});
app.use(normalizeCookiesMiddleware);
app.use(cookieParser());
app.use(rateLimitMiddleware(CORE_RATE_LIMITS));
app.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use(syncChangeWatcher);

registerHealthRoutes(app);
registerMetricsRoute(app);
registerVersionRoutes(app, authenticateJWT, requireAdmin);

registerEncryptionRoutes(app, requireAdmin);

registerExportRoute(app, authenticateJWT);
registerImportRoute(app, authenticateJWT);
registerExportPreviewRoute(app, authenticateJWT);
registerRestoreRoute(app, requireAdmin);
registerDiskSpaceRoute(app, requireAdmin);
registerServerBackupRoutes(app, requireAdmin);

app.use("/users", userRoutes);
app.use("/host", hostRoutes);
app.use("/credentials", credentialsRoutes);
app.use("/ssh-auth", sshAuthRoutes);
app.use("/rbac", rbacRoutes);
app.use("/open-tabs", openTabsRoutes);
app.use("/user-preferences/look", lookRoutes);
app.use("/user-preferences", userPreferencesRoutes);
app.use("/host-sidebar/preferences", hostSidebarPreferencesRoutes);
app.use("/credential-sidebar/preferences", credentialSidebarPreferencesRoutes);
app.use("/ui-preferences", uiPreferencesRoutes);
registerAuditLogRoutes(app, authenticateJWT);
app.use("/sync", syncForwarder);
app.use("/dashboard", dashboardRoutes);
app.use("/operations", operationsRoutes);
app.use("/jobs", jobsRouter);
app.use("/events", eventsRouter);
app.use("/diagnostics", diagnosticsRoutes);
app.use("/plugins/frame-registrations", frameRegistrationRoutes);
app.use("/plugins", pluginRoutes);
app.use(
  "/plugin-assets",
  createPluginAssetsRouter((id) => getPluginRuntime().loader.get(id), {
    frameDir: findFrameRuntimeDir,
    framePage,
    frameCsp: (req, pluginId) =>
      pluginFrameCsp({
        baseUrl: getRequestBaseUrl(req),
        pluginId,
        hash: frameImportMapHash(),
        ancestors: frameAncestors(),
        desktop: isEmbeddedBackend(),
      }),
  }),
);
app.use("/plugin-api/core", pluginCoreRoutes);
mountPluginApi(app);
mountPluginLegacyPaths(app, () =>
  getPluginRuntime()
    .loader.list()
    .filter((plugin) => plugin.state === "active")
    .map((plugin) => ({
      id: plugin.id,
      legacyPaths: plugin.manifest.contributes?.http?.legacyPaths ?? [],
      legacyRedirects: plugin.manifest.contributes?.http?.legacyRedirects ?? [],
    }))
    .filter(
      (plugin) =>
        plugin.legacyPaths.length > 0 || plugin.legacyRedirects.length > 0,
    ),
);

serveFrontend(app);

app.use(finalErrorHandler);

// The desktop app moves its embedded backend off 30001 when that is taken.
const HTTP_PORT = Number(process.env.EMBEDDED_BACKEND_PORT) || 30001;

async function initializeSecurity() {
  try {
    const authManager = AuthManager.getInstance();
    await authManager.initialize();

    DataCrypto.initialize();

    const isValid = true;
    if (!isValid) {
      throw new Error("Security system validation failed");
    }
  } catch (error) {
    databaseLogger.error("Failed to initialize security system", error, {
      operation: "security_init_error",
    });
    throw error;
  }
}

registerMigrationRoutes(app, authenticateJWT, requireAdmin);

const httpServer = http.createServer(app);
allowLongRequests(httpServer);

// Plugin sockets ride this server at /plugin-ws/<id>/<path>. Anything else is
// left alone, so core's own upgrade handling is unaffected.
attachPluginWebSockets(httpServer);
registerSshRelay();

httpServer.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    databaseLogger.error(
      `Port ${HTTP_PORT} is already in use. Kill the existing process and retry.`,
      err,
      {
        operation: "http_server_port_conflict",
        port: HTTP_PORT,
      },
    );
    process.exit(1);
  }
  throw err;
});

export const serverReady = new Promise<void>((resolve) => {
  httpServer.listen(HTTP_PORT, "127.0.0.1", async () => {
    if (!fs.existsSync(uploadsDir())) {
      fs.mkdirSync(uploadsDir(), { recursive: true });
    }

    await initializeSecurity();
    resolve();
  });
});

const sslConfig = getTlsConfig();
if (sslConfig.enabled) {
  databaseLogger.info(`SSL is enabled`, {
    operation: "ssl_info",
    ssl_port: sslConfig.port,
    backend_http_port: HTTP_PORT,
  });
}

let activeHttpsServer: https.Server | null = null;

// Built through the TLS service so a new certificate can be swapped in, or
// HTTPS started, without a restart.
void configureDirectHttps((options) => {
  const port = getTlsConfig().port;
  const httpsServer = https.createServer(options, app);
  allowLongRequests(httpsServer);
  activeHttpsServer = httpsServer;

  attachPluginWebSockets(httpsServer);

  httpsServer.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      databaseLogger.error(
        `SSL port ${port} is already in use. Kill the existing process and retry.`,
        err,
        {
          operation: "https_server_port_conflict",
          port,
        },
      );
      return;
    }
    databaseLogger.error("HTTPS server error", err, {
      operation: "https_server_error",
    });
  });

  httpsServer.listen(port, "127.0.0.1", () => {
    databaseLogger.success(`Backend is now also listening for HTTPS directly`, {
      operation: "https_server_started",
      port,
    });
  });
  return httpsServer;
});

function closeServerWithTimeout(
  server: http.Server | https.Server | null,
  timeoutMs: number,
): Promise<void> {
  if (!server || !server.listening) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      server.closeAllConnections?.();
      done();
    }, timeoutMs);
    timer.unref?.();
    server.close(() => done());
    server.closeIdleConnections?.();
  });
}

/**
 * Marks the server as draining for readiness probes and stops accepting new
 * HTTP/HTTPS connections while giving in-flight requests a bounded window.
 */
export async function drainHttpServer(timeoutMs = 1000): Promise<void> {
  startDraining();
  await Promise.all([
    closeServerWithTimeout(httpServer, timeoutMs),
    closeServerWithTimeout(activeHttpsServer, timeoutMs),
  ]);
}
