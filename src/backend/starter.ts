import { getErrorMessage } from "./utils/error-message.js";
import dotenv from "dotenv";
import { promises as fs, readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { AutoSSLSetup } from "./tls/self-signed.js";
import { DatabaseSaveTrigger } from "./database/database-save-trigger.js";
import { SystemCrypto } from "./crypto/system-crypto.js";
import {
  systemLogger,
  versionLogger,
  setGlobalLogLevel,
} from "./logging/logger.js";
import { getTrustedProxyAuthConfig } from "./auth/trusted-proxy-auth.js";
import { createShutdown, exitWithParent } from "./utils/shutdown.js";
import { onParentMessage, sendToParent } from "./utils/parent-channel.js";
import { RESTART_EXIT_CODE, setRestart } from "./utils/restart.js";
import {
  assertRestored,
  noteRestore,
  putRestoredDataInPlace,
  undoRemoteRestore,
} from "./server-backup/start.js";
import { installConsoleCapture } from "./logging/log-buffer.js";

installConsoleCapture();

const embedded = process.env.ELECTRON_EMBEDDED === "true";
// The desktop app kills the backend after 5 s, Docker after 10 s.
const SHUTDOWN_TOTAL_MS = embedded ? 4000 : 8500;
// Kept back from plugins so the database still gets saved.
const SHUTDOWN_HTTP_DRAIN_MS = embedded ? 750 : 1500;
const SHUTDOWN_DATABASE_RESERVE_MS = 1500;

let databaseOpen = false;
let httpServerLoaded = false;
let persistOnShutdown = false;

const gracefulShutdown = createShutdown(
  () => [
    {
      name: "http",
      maxMs: SHUTDOWN_HTTP_DRAIN_MS,
      run: async () => {
        if (!httpServerLoaded) return;
        const { stopCoreTimers } = await import("./schedule/timers.js");
        stopCoreTimers();
        const { drainHttpServer } = await import("./database/database.js");
        await drainHttpServer(SHUTDOWN_HTTP_DRAIN_MS);
      },
    },
    {
      // Plugin workers and processes stop before the database goes away, so
      // a plugin mid-write cannot outlive it.
      name: "plugins",
      maxMs: Math.max(
        500,
        SHUTDOWN_TOTAL_MS -
          SHUTDOWN_HTTP_DRAIN_MS -
          SHUTDOWN_DATABASE_RESERVE_MS,
      ),
      run: async () => {
        const { shutdownPlugins } = await import("./plugins/index.js");
        await shutdownPlugins();
      },
    },
    {
      // Only SQLite has anything to flush. On a client-server engine the
      // writes committed as they happened.
      name: "database",
      run: async () => {
        if (!databaseOpen) return;
        if (persistOnShutdown) {
          try {
            await DatabaseSaveTrigger.forceSave("shutdown_explicit_save");
            systemLogger.info("Database saved to disk before exit", {
              operation: "shutdown_db_saved",
            });
          } catch (error) {
            systemLogger.error(
              "Failed to save database during shutdown",
              error,
              { operation: "shutdown_db_save_failed" },
            );
          }
        }
        const { closeDatabase } = await import("./database/db/index.js");
        closeDatabase();
        const { releaseInstanceLock } =
          await import("./database/instance-lock.js");
        await releaseInstanceLock();
      },
    },
  ],
  {
    totalMs: SHUTDOWN_TOTAL_MS,
    exit: (code) => process.exit(code),
    log: (message) => systemLogger.info(message, { operation: "shutdown" }),
  },
);

// Registered before startup, so quitting while the backend still starts
// works too.
process.on("SIGINT", () => void gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"));
setRestart((reason) => void gracefulShutdown(reason, RESTART_EXIT_CODE));
onParentMessage((msg) => {
  if ((msg as { type?: string } | null)?.type === "shutdown") {
    void gracefulShutdown("IPC shutdown");
  }
});
if (process.send) {
  exitWithParent(gracefulShutdown, { exit: (code) => process.exit(code) });
}

/**
 * host:port from DATABASE_URL for the startup log. Parsed rather than printed
 * so the password the URL also carries never reaches the logs.
 */
function describeDatabaseHost(): string {
  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) return "unknown";

  try {
    const { host } = new URL(raw);
    return host || "unknown";
  } catch {
    return "unknown";
  }
}

async function provisionLocalDesktopUserIfNeeded(): Promise<void> {
  const { createCurrentUserRepository, createCurrentRoleRepository } =
    await import("./database/repositories/factory.js");
  const { AuthManager } = await import("./auth/auth-manager.js");
  const crypto = await import("crypto");

  const userRepository = createCurrentUserRepository();
  const existingCount = await userRepository.countAll();
  if (existingCount > 0) {
    const allUsers = await userRepository.listAll();
    for (const user of allUsers) {
      try {
        await AuthManager.getInstance().registerUser(user.id);
      } catch (dekError) {
        systemLogger.error(
          "Failed to verify/provision data-encryption key for existing user",
          dekError,
          { operation: "desktop_dek_healing", userId: user.id },
        );
      }
    }
    return;
  }

  const id = crypto.randomUUID();
  const { isFirstUser } = await userRepository.createFirstLocalUser({
    id,
    username: "local",
    passwordHash: "",
  });

  try {
    await createCurrentRoleRepository().assignRoleNameToUser({
      userId: id,
      roleName: isFirstUser ? "admin" : "user",
      grantedBy: id,
    });
  } catch (roleError) {
    systemLogger.error(
      "Failed to assign default role to auto-provisioned local user",
      roleError,
      { operation: "desktop_auto_provision_role" },
    );
  }

  await AuthManager.getInstance().registerUser(
    id,
    crypto.randomBytes(32).toString("hex"),
  );

  systemLogger.success("Auto-provisioned local desktop user", {
    operation: "desktop_auto_provision",
    userId: id,
  });
}

(async () => {
  const initStartTime = Date.now();
  try {
    dotenv.config({ quiet: true });

    const dataDir = process.env.DATA_DIR || "./db/data";
    const { holdDataFolder } = await import("./database/instance-lock.js");
    await holdDataFolder(dataDir);
    putRestoredDataInPlace(dataDir);
    const envPath = path.join(dataDir, ".env");
    try {
      await fs.access(envPath);
      const persistentConfig = dotenv.config({ path: envPath, quiet: true });
      if (persistentConfig.parsed) {
        Object.assign(process.env, persistentConfig.parsed);
      }
    } catch {
      // expected - env file may not exist
    }

    // The desktop app's fuses stop Node reading NODE_EXTRA_CA_CERTS itself.
    const { cachedExtraCaCertificates, trustExtraCertificates } =
      await import("./network/extra-ca.js");
    if (!trustExtraCertificates(cachedExtraCaCertificates())) {
      if (process.env.NODE_EXTRA_CA_CERTS) {
        systemLogger.warn(
          "NODE_EXTRA_CA_CERTS is set but no certificates could be added from it",
          { operation: "extra_ca_certs" },
        );
      }
    }

    systemLogger.info("Termix backend initialization started", {
      operation: "backend_init_start",
      nodeEnv: process.env.NODE_ENV || "production",
      port: process.env.PORT || 4090,
    });

    let version = process.env.VERSION || "unknown";
    if (version === "unknown") {
      const candidates = [
        path.join(process.cwd(), "package.json"),
        path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          "../../../package.json",
        ),
      ];
      for (const packageJsonPath of candidates) {
        try {
          const packageJson = JSON.parse(
            readFileSync(packageJsonPath, "utf-8"),
          );
          if (packageJson.version) {
            version = packageJson.version;
            break;
          }
        } catch {
          // try the next location
        }
      }
    }
    process.env.VERSION = version;

    versionLogger.info(`Termix Backend starting - Version: ${version}`, {
      operation: "startup",
      version: version,
    });

    if (process.env.TERMIX_LAB_EXEC_CAPTURE) {
      const [{ captureAllExecs }, { Client }] = await Promise.all([
        import("./plugins/exec-capture.js"),
        import("ssh2"),
      ]);
      captureAllExecs(Client.prototype);
    }

    const trustedProxyAuth = getTrustedProxyAuthConfig();

    const systemCrypto = SystemCrypto.getInstance();
    await systemCrypto.initializeJWTSecret();
    await systemCrypto.initializeDatabaseKey();
    await systemCrypto.initializeEncryptionKey();
    await systemCrypto.initializeInternalAuthToken();

    const { needsExplicitPersist, resolveDatabaseDialect } =
      await import("./database/db/dialect.js");
    const databaseDialect = resolveDatabaseDialect();

    await AutoSSLSetup.initialize();
    systemLogger.success("SSL setup completed", {
      operation: "backend_init_ssl",
      sslEnabled: process.env.ENABLE_SSL === "true",
    });

    await undoRemoteRestore(dataDir, databaseDialect);
    const dbModule = await import("./database/db/index.js");
    await dbModule.initializeDatabase();
    databaseOpen = true;
    persistOnShutdown = needsExplicitPersist(databaseDialect);
    // Naming the engine makes a misconfiguration obvious: without it, a bad
    // DATABASE_DIALECT silently falls back to SQLite and looks like data loss.
    systemLogger.success(`Database initialized (${databaseDialect})`, {
      operation: "backend_init_db",
      dialect: databaseDialect,
      // Host only, never the credentials the URL also carries.
      ...(needsExplicitPersist(databaseDialect)
        ? {}
        : { host: describeDatabaseHost() }),
    });

    if (trustedProxyAuth.enabled) {
      // Enabled external login methods are refused at runtime instead: their
      // plugins are not running yet at this point.
      const { createCurrentUserAuthRepository, createCurrentUserRepository } =
        await import("./database/repositories/factory.js");
      const [users, secondFactorUsers] = await Promise.all([
        createCurrentUserRepository().listAll(),
        createCurrentUserAuthRepository().listUserIdsWithSecondFactors(),
      ]);
      const conflictingUser = users.some(
        (user) => user.isExternal || secondFactorUsers.has(user.id),
      );
      if (process.env.OIDC_CLIENT_ID || conflictingUser) {
        throw new Error(
          "Trusted proxy authentication cannot start while OIDC or a second factor is enabled",
        );
      }
      systemLogger.info("Trusted proxy authentication enabled", {
        operation: "trusted_proxy_auth_enabled",
        usernameHeader: trustedProxyAuth.usernameHeader,
        roleHeader: trustedProxyAuth.roleHeader,
        trustedProxyCount: trustedProxyAuth.trustedProxies.length,
      });
    }

    const { runCoreBootMigrations } = await import("./boot.js");
    await runCoreBootMigrations();

    // Status comes from whichever plugin provides it; none means unknown.
    const { hostStatus } = await import("./plugins/host-status-provider.js");
    hostStatus.start();

    // Counted before the desktop user is provisioned, so a first desktop
    // run counts as a fresh install too.
    const { createCurrentUserRepository } =
      await import("./database/repositories/factory.js");
    const freshInstall = (await createCurrentUserRepository().countAll()) === 0;
    assertRestored(dataDir, freshInstall);

    if (process.env.ELECTRON_EMBEDDED === "true") {
      await provisionLocalDesktopUserIfNeeded();
    }

    // The local desktop app has no login to guard.
    if (process.env.ELECTRON_EMBEDDED !== "true") {
      const { setLoginRulesCheck } = await import("./auth/policy.js");
      const { loginRulesStarted } = await import("./plugins/index.js");
      setLoginRulesCheck(loginRulesStarted);
    }

    const { loadAllowedAddresses } =
      await import("./http/allowed-addresses.js");
    await loadAllowedAddresses();

    const { serverReady } = await import("./database/database.js");
    httpServerLoaded = true;
    await serverReady;

    // Before any role is edited: a role may hold a plugin permission whose
    // plugin is disabled or gone, and PUT /rbac/roles/:id has to keep
    // accepting it.
    const { primeKnownPermissions } =
      await import("./rbac/known-permissions.js");
    await primeKnownPermissions();
    // Plugins serve their routes under /plugin-api/<id>/ and /plugin-ws/<id>/
    // through ctx on activate, and start their own schedulers there, so
    // disabling one answers 503 instead of leaving a dead import here. The
    // dashboard's uptime and recent-activity routes are core forwarders and are
    // mounted on the main server in database.ts.

    // Initialize log level from database settings
    const { getCurrentSettingValue } =
      await import("./database/repositories/factory.js");
    const logLevel = getCurrentSettingValue("log_level");
    if (logLevel) {
      setGlobalLogLevel(logLevel);
      systemLogger.info(`Log level set to: ${logLevel}`, {
        operation: "log_level_init",
      });
    }

    // The desktop app opens its window on this, then keeps its loading screen
    // up until plugins-listed below. Plugins start in the background, and the
    // shell shows a plugin that is still starting as loading.
    // Log output can be filtered by the configured level or split across chunks.
    if (
      process.env.ELECTRON_EMBEDDED === "true" &&
      process.env.TERMIX_DEV_RELOAD !== "true"
    ) {
      sendToParent({ type: "backend-ready" });
    }
    // Before this the plugin list has none of the plugins on disk, and the
    // shell would draw its layout as missing.
    let pluginsListed = false;
    const announcePluginsListed = () => {
      if (pluginsListed || process.env.ELECTRON_EMBEDDED !== "true") return;
      pluginsListed = true;
      sendToParent({ type: "plugins-listed" });
    };

    // Last, so a plugin's activate() sees a fully wired server. A plugin that
    // fails to load must not stop the backend, so this never rejects.
    try {
      const { startAdminAlerts } = await import("./notify/admin-alerts.js");
      startAdminAlerts();
      const { startMemoryWatch } = await import("./plugins/sandbox/memory.js");
      startMemoryWatch();
      const { startAuditChainChecks } = await import("./audit/audit-chain.js");
      startAuditChainChecks();
      const { startAdminHolds } = await import("./auth/admin-holds.js");
      startAdminHolds();
      const { startRecoveryWatch } = await import("./recovery/requests.js");
      startRecoveryWatch();
    } catch (error) {
      systemLogger.warn("Security checks failed to start", {
        operation: "security_checks_start",
        error: getErrorMessage(error),
      });
    }

    try {
      const { startOperationsMaintenance } =
        await import("./operations/maintenance.js");
      await startOperationsMaintenance();
      const { startSecretReminders } =
        await import("./credentials/secret-reminders.js");
      startSecretReminders();
      const { startCredentialChanges } =
        await import("./credentials/change/runs.js");
      startCredentialChanges();
      const { initializePlugins } = await import("./plugins/index.js");
      const loaded = await initializePlugins({
        freshInstall,
        onListed: announcePluginsListed,
      });
      if (loaded.length > 0) {
        systemLogger.info(`Loaded ${loaded.length} plugin(s)`, {
          operation: "plugin_init",
        });
      }

      const { runPluginDataMigrations } =
        await import("./upgrade/boot-migrations.js");
      await runPluginDataMigrations();

      // After the plugins, so the alerts feature is there to tell admins.
      const { startDiskWatch } = await import("./notify/disk-watch.js");
      startDiskWatch();

      const { startHostSourceSchedule } =
        await import("./hosts/sources/schedule.js");
      startHostSourceSchedule();
      const { startTrashExpiry } = await import("./trash/schedule.js");
      startTrashExpiry();

      const { startPluginAutoUpdate } =
        await import("./plugins/auto-update.js");
      startPluginAutoUpdate();
      const { startTrustChecks } = await import("./plugins/revocations.js");
      startTrustChecks();

      const inventoryFile = process.env.TERMIX_ROUTE_INVENTORY_FILE;
      if (inventoryFile) {
        const { writeRouteInventory } =
          await import("./plugins/route-inventory.js");
        writeRouteInventory(inventoryFile);
      }
    } catch (error) {
      systemLogger.warn("Plugin runtime failed to initialize", {
        operation: "plugin_init",
        error: getErrorMessage(error),
      });
    }
    // No plugins, or the runtime failed before it listed them.
    announcePluginsListed();

    // Sync itself starts with the plugin that provides it.
    if (process.env.ELECTRON_EMBEDDED === "true") {
      try {
        const { startDesktopUpdateCheck } =
          await import("./updates/desktop-update-check.js");
        startDesktopUpdateCheck();
      } catch (error) {
        systemLogger.warn("Desktop update check failed to start", {
          operation: "update_check_start",
          error: getErrorMessage(error),
        });
      }
    }

    systemLogger.success("Termix backend started successfully", {
      operation: "backend_init_complete",
      port: process.env.PORT || 4090,
      ssl: process.env.ENABLE_SSL === "true",
      duration: Date.now() - initStartTime,
    });

    const { afterGoodStart } = await import("./upgrade/old-plugins/index.js");
    const { logRetiredEnv } = await import("./server/retired-env.js");
    logRetiredEnv();
    const { tellAdminsGuacdIsGone } =
      await import("./upgrade/guacd-retirement.js");
    void afterGoodStart().then(() => tellAdminsGuacdIsGone());
    void noteRestore(dataDir)
      .then(() => import("./server-backup/schedule.js"))
      .then(({ startServerBackupSchedule }) => startServerBackupSchedule());

    // dev.mjs starts reloading plugins once it hears this, so here it waits
    // for them.
    if (process.env.TERMIX_DEV_RELOAD === "true") {
      sendToParent({ type: "backend-ready" });
    }

    if (process.env.TERMIX_DEV_RELOAD === "true") {
      const { listenForDevReloads } = await import("./plugins/dev-reload.js");
      listenForDevReloads();
    }

    // A single bad request must not take the server down. Exit only on errors
    // that leave the process genuinely unusable; log and keep serving
    // otherwise, since these are almost always scoped to one connection.
    const isFatalError = (error: unknown): boolean => {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ERR_WORKER_OUT_OF_MEMORY") return true;
      if (error instanceof RangeError) {
        return /call stack|heap out of memory/i.test(error.message);
      }
      return false;
    };

    process.on("uncaughtException", (error) => {
      systemLogger.error("Uncaught exception occurred", error, {
        operation: "error_handling",
        fatal: isFatalError(error),
      });
      if (isFatalError(error)) {
        process.exit(1);
      }
    });

    process.on("unhandledRejection", (reason) => {
      systemLogger.error("Unhandled promise rejection", reason, {
        operation: "error_handling",
        fatal: isFatalError(reason),
      });
      if (isFatalError(reason)) {
        process.exit(1);
      }
    });
  } catch (error) {
    systemLogger.error("Failed to initialize backend services", error, {
      operation: "startup_failed",
    });
    process.exit(1);
  }
})();
