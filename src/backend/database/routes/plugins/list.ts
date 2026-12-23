// Listing installed plugins, their processes and update checks.

import type { AuthenticatedRequest } from "../../../../types/index.js";
import { type Request, type Response, type Router } from "express";
import { databaseLogger } from "../../../logging/logger.js";
import {
  createCurrentPluginPermissionGrantRepository,
  createCurrentPluginRepository,
} from "../../repositories/factory.js";
import { getPluginRuntime } from "../../../plugins/index.js";
import { isRetiredLookRecord } from "../../../plugins/loader.js";
import {
  isLegacyPluginApi,
  resolvePluginDesktopMode,
} from "../../../plugins/sdk/manifest.js";
import { describePluginFrontend } from "../../../plugins/assets.js";
import { mayRunInSafeMode } from "../../../plugins/safe-mode.js";
import { getPluginPublicHttpRoutes } from "../../../plugins/http.js";
import { getPluginPublicWsRoutes } from "../../../plugins/ws.js";
import { isLinkedDesktop } from "../../../plugins/manage.js";
import { readInstalledProvenance } from "../../../plugins/registry-index.js";
import { needsPluginUpdate } from "../../../plugins/update-impact.js";
import { getLocalVersion } from "../../../utils/app-version.js";
import {
  pluginDocsUrl,
  pluginEnvVars,
  pluginFeatures,
  youtubeVideoId,
  type PluginEnvVar,
} from "../../../plugins/manifest.js";
import {
  authenticateJWT,
  permissionManager,
  requireManagePlugins,
  isManagedByLinkedServer,
  sendManageError,
} from "./shared.js";

export function registerListRoutes(router: Router): void {
  router.get("/", authenticateJWT, async (req: Request, res: Response) => {
    try {
      const userId = (req as AuthenticatedRequest).userId as string;
      const records = await createCurrentPluginRepository().listAll();
      const { loader } = getPluginRuntime();
      const live = new Map(loader.list().map((p) => [p.id, p]));

      const canManage = await permissionManager.hasPermission(
        userId,
        "admin.plugins.manage",
      );
      const linked = await isLinkedDesktop();
      const deviceOff = linked
        ? await (
            await import("../../../sync/client/device-plugins.js")
          ).listDeviceOffPlugins()
        : new Set<string>();

      // One query for every plugin rather than one per plugin.
      const grantsByPlugin = new Map<string, string[]>();
      if (canManage) {
        const grants =
          await createCurrentPluginPermissionGrantRepository().listAll();
        for (const grant of grants) {
          const list = grantsByPlugin.get(grant.pluginId) ?? [];
          list.push(grant.capability);
          grantsByPlugin.set(grant.pluginId, list);
        }
      }

      const plugins = await Promise.all(
        records.map(async (record) => {
          const loaded = live.get(record.id);

          let contributes: unknown = null;
          let capabilities: string[] = [];
          let icon: string | undefined;
          let dependencies: Record<string, string> = {};
          let optionalDependencies: Record<string, string> = {};
          let description: string | undefined;
          let author: string | undefined;
          let repository: string | undefined;
          let videoId: string | undefined;
          let features: string[] = [];
          let docs: string | undefined;
          let env: PluginEnvVar[] = [];
          const engine: { api?: string; termix?: string } = {};
          let desktopMode: unknown = loaded
            ? resolvePluginDesktopMode(loaded.manifest)
            : undefined;
          let retired = false;
          try {
            const manifest = JSON.parse(record.manifestJson) as {
              contributes?: unknown;
              capabilities?: unknown;
              icon?: unknown;
              description?: unknown;
              author?: unknown;
              repository?: unknown;
              video?: unknown;
              features?: unknown;
              docs?: unknown;
              env?: unknown;
              dependencies?: Record<string, string>;
              optionalDependencies?: Record<string, string>;
              desktop?: unknown;
              runtime?: unknown;
              engine?: { api?: unknown; termix?: unknown };
            };
            if (typeof manifest?.engine?.api === "string") {
              engine.api = manifest.engine.api;
            }
            if (typeof manifest?.engine?.termix === "string") {
              engine.termix = manifest.engine.termix;
            }
            desktopMode = loaded
              ? resolvePluginDesktopMode(loaded.manifest)
              : (manifest?.desktop ??
                (manifest?.runtime === "desktop" ? "local" : undefined));
            retired = isRetiredLookRecord(record.id, manifest);
            contributes = manifest?.contributes ?? null;
            capabilities = Array.isArray(manifest?.capabilities)
              ? (manifest.capabilities as string[])
              : [];
            icon =
              typeof manifest?.icon === "string" ? manifest.icon : undefined;
            dependencies = manifest?.dependencies ?? {};
            optionalDependencies = manifest?.optionalDependencies ?? {};
            description =
              typeof manifest?.description === "string"
                ? manifest.description
                : undefined;
            const rawAuthor = manifest?.author as
              { name?: unknown } | undefined;
            author =
              typeof rawAuthor?.name === "string" ? rawAuthor.name : undefined;
            repository =
              typeof manifest?.repository === "string"
                ? manifest.repository
                : undefined;
            videoId = youtubeVideoId(manifest?.video) ?? undefined;
            features = pluginFeatures(manifest?.features);
            docs = pluginDocsUrl(manifest?.docs) ?? undefined;
            env = pluginEnvVars(manifest?.env);
          } catch {
            contributes = null;
          }

          const summary = {
            id: record.id,
            name: record.name,
            version: record.version,
            // A layout or theme plugin never loads now. It shows as off, and
            // its saved state stays for a downgrade.
            enabled: record.state === "enabled" && !retired,
            state: retired
              ? "retired"
              : record.state === "enabled" &&
                  loaded?.state !== "active" &&
                  !mayRunInSafeMode(record.id, loader.list())
                ? "safe-mode"
                : (loaded?.state ?? record.state),
            runsOnServer: linked && desktopMode === "server",
            engine,
            contributes,
            icon,
            dependencies,
            optionalDependencies,
            docs,
            videoId,
            repository,
            ...describePluginFrontend(loaded),
            // Says why it can't run, so its places point to an update.
            ...((!loaded || loaded.state === "blocked") &&
            record.source !== "builtin" &&
            needsPluginUpdate(engine, getLocalVersion(), retired)
              ? { needsUpdate: true }
              : {}),
          };

          if (!canManage) {
            // The shell checks this declaration before opening the person's
            // WebAuthn prompt. The ceremony endpoint still checks the session.
            return capabilities.includes("auth:provide")
              ? { ...summary, capabilities: ["auth:provide"] }
              : summary;
          }

          const legacyApi = isLegacyPluginApi(engine.api ?? "");
          return {
            ...summary,
            // process: its own process. legacy: made for plugin API 1, which
            // no longer runs.
            isolation: legacyApi ? "legacy" : "process",
            tier: record.tier,
            source: record.source,
            registryId: record.registryId ?? null,
            autoUpdate: Boolean(record.autoUpdate),
            pinnedVersion: record.pinnedVersion ?? null,
            channel: record.channel ?? "stable",
            description,
            author,
            features,
            env,
            signedBy: loaded?.signedBy ?? null,
            provenance: readInstalledProvenance(loaded?.artifact),
            managedByServer:
              linked && (await isManagedByLinkedServer(record.id)),
            offOnThisDevice: linked && deviceOff.has(record.id),
            capabilities,
            grantedCapabilities: grantsByPlugin.get(record.id) ?? [],
            lastError: loaded?.lastError ?? record.lastError ?? null,
            publicRoutes: {
              http: getPluginPublicHttpRoutes(record.id),
              ws: getPluginPublicWsRoutes(record.id),
            },
          };
        }),
      );

      res.json(plugins);
    } catch (error) {
      databaseLogger.error(
        "Failed to list plugins",
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_list" },
      );
      res.status(500).json({ error: "Failed to list plugins" });
    }
  });

  /**
   * @openapi
   * /plugins/processes:
   *   get:
   *     summary: Memory used by Termix and each plugin process
   *     description: Every plugin process with its state, why it stays up (null when it stops when idle), what keeps an idle capable one up for now (busy) and its resident memory while it runs, plus Termix's own memory, the total, and the memory limit of the container or machine. low is true when the total is past 80% of the limit.
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: The memory report.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       500:
   *         description: The report could not be built.
   */
  router.get(
    "/processes",
    authenticateJWT,
    requireManagePlugins,
    async (_req: Request, res: Response) => {
      try {
        const { currentMemoryReport } =
          await import("../../../plugins/sandbox/memory.js");
        res.setHeader("Cache-Control", "no-store");
        res.json(await currentMemoryReport());
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to read plugin memory",
          "plugin_processes",
        );
      }
    },
  );

  /**
   * @openapi
   * /plugins/update-check:
   *   get:
   *     summary: Plugins the next Termix release would turn off
   *     description: Looks up the newest Termix release on this instance's channel and lists the installed plugins that would not load on it, so an admin can update them first. reason api means the plugin was made for plugin API 1, reason termix means its engine.termix range leaves that version out (needs says which range it asks for). version is null when no newer release is known.
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: The newest version and the plugins it would turn off.
   *       403:
   *         description: The caller lacks admin.plugins.manage.
   *       500:
   *         description: The check could not run.
   */
  router.get(
    "/update-check",
    authenticateJWT,
    requireManagePlugins,
    async (_req: Request, res: Response) => {
      try {
        const { getLocalVersion } =
          await import("../../../utils/app-version.js");
        const { fetchLatestRelease, updateStatus } =
          await import("../../../updates/latest-release.js");
        const { getCoreChannel } =
          await import("../../../updates/update-channel.js");
        const { pluginsBlockedOn } =
          await import("../../../plugins/update-impact.js");
        const local = getLocalVersion();
        let latest = null;
        if (local) {
          // Offline or rate limited: no newer release is known, not an error.
          try {
            latest = await fetchLatestRelease(await getCoreChannel(local));
          } catch (error) {
            databaseLogger.warn("Could not look up the newest Termix release", {
              operation: "plugin_update_check",
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        if (
          !local ||
          !latest ||
          updateStatus(local, latest.version) !== "requires_update"
        ) {
          return res.json({ version: null, blocked: [] });
        }
        const installed = [];
        for (const record of await createCurrentPluginRepository().listAll()) {
          try {
            installed.push({
              id: record.id,
              enabled: record.state === "enabled",
              manifest: JSON.parse(record.manifestJson),
            });
          } catch {
            // A record without a readable manifest can't load anyway.
          }
        }
        res.json({
          version: latest.version,
          blocked: pluginsBlockedOn(latest.version, installed),
        });
      } catch (error) {
        sendManageError(
          res,
          error,
          "Failed to check plugins against the next release",
          "plugin_update_check",
        );
      }
    },
  );
}
