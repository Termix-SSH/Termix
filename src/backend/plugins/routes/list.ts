// Listing installed plugins, their processes and update checks.

import type { AuthenticatedRequest } from "../../../types/index.js";
import { type Request, type Response, type Router } from "express";
import { databaseLogger } from "../../logging/logger.js";
import {
  createCurrentPluginPermissionGrantRepository,
  createCurrentPluginRepository,
} from "../../database/repositories/factory.js";
import { getPluginRuntime } from "../runtime.js";
import { isRetiredLookRecord } from "../install-checks.js";
import {
  isLegacyPluginApi,
  resolvePluginDesktopMode,
} from "../sdk/manifest.js";
import { describePluginFrontend } from "../assets.js";
import { mayRunInSafeMode } from "../safe-mode.js";
import { getPluginPublicHttpRoutes } from "../http.js";
import { getPluginPublicWsRoutes } from "../ws.js";
import { isLinkedDesktop } from "../manage.js";
import { readInstalledProvenance } from "../registry-index.js";
import { needsPluginUpdate } from "../update-impact.js";
import { getLocalVersion } from "../../utils/app-version.js";
import {
  pluginDocsUrl,
  pluginEnvVars,
  pluginFeatures,
  youtubeVideoId,
  type PluginEnvVar,
} from "../manifest.js";
import {
  authenticateJWT,
  permissionManager,
  requireManagePlugins,
  isManagedByLinkedServer,
  sendManageError,
} from "./shared.js";
import type { LoadedPlugin } from "../loaded.js";
import { withPhoneEntries } from "./phone-entries.js";
import type { PluginRecord } from "../../database/repositories/plugin-repository.js";
import { getErrorMessage } from "../../utils/error-message.js";

interface RecordManifest {
  contributes: unknown;
  capabilities: string[];
  icon?: string;
  description?: string;
  author?: string;
  repository?: string;
  videoId?: string;
  features: string[];
  docs?: string;
  env: PluginEnvVar[];
  engine: { api?: string; termix?: string };
  dependencies: Record<string, string>;
  optionalDependencies: Record<string, string>;
  desktopMode: unknown;
  retired: boolean;
}

function textOf(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function parseManifest(json: string): Record<string, unknown> {
  try {
    return (JSON.parse(json) as Record<string, unknown> | null) ?? {};
  } catch {
    return {};
  }
}

/** What the saved manifest says. One that can't be read gives empty fields. */
function readRecordManifest(
  record: PluginRecord,
  loaded: LoadedPlugin | undefined,
): RecordManifest {
  const manifest = parseManifest(record.manifestJson);
  const engine = manifest.engine as Record<string, unknown> | undefined;
  const author = manifest.author as { name?: unknown } | undefined;
  return {
    contributes: manifest.contributes ?? null,
    capabilities: Array.isArray(manifest.capabilities)
      ? (manifest.capabilities as string[])
      : [],
    icon: textOf(manifest.icon),
    description: textOf(manifest.description),
    author: textOf(author?.name),
    repository: textOf(manifest.repository),
    videoId: youtubeVideoId(manifest.video) ?? undefined,
    features: pluginFeatures(manifest.features),
    docs: pluginDocsUrl(manifest.docs) ?? undefined,
    env: pluginEnvVars(manifest.env),
    engine: { api: textOf(engine?.api), termix: textOf(engine?.termix) },
    dependencies: (manifest.dependencies as Record<string, string>) ?? {},
    optionalDependencies:
      (manifest.optionalDependencies as Record<string, string>) ?? {},
    desktopMode: loaded
      ? resolvePluginDesktopMode(loaded.manifest)
      : (manifest.desktop ??
        (manifest.runtime === "desktop" ? "local" : undefined)),
    retired: isRetiredLookRecord(record.id, manifest),
  };
}

function shownState(
  record: PluginRecord,
  loaded: LoadedPlugin | undefined,
  retired: boolean,
  mayRun: () => boolean,
): string {
  if (retired) return "retired";
  if (record.state === "enabled" && loaded?.state !== "active" && !mayRun()) {
    return "safe-mode";
  }
  return loaded?.state ?? record.state;
}

function describeForAdmin(
  record: PluginRecord,
  loaded: LoadedPlugin | undefined,
  info: RecordManifest,
) {
  return {
    // process: its own process. legacy: made for plugin API 1, which no
    // longer runs.
    isolation: isLegacyPluginApi(info.engine.api ?? "") ? "legacy" : "process",
    tier: record.tier,
    source: record.source,
    registryId: record.registryId ?? null,
    autoUpdate: Boolean(record.autoUpdate),
    pinnedVersion: record.pinnedVersion ?? null,
    channel: record.channel ?? "stable",
    description: info.description,
    author: info.author,
    features: info.features,
    env: info.env,
    signedBy: loaded?.signedBy ?? null,
    provenance: readInstalledProvenance(loaded?.artifact),
    capabilities: info.capabilities,
    lastError: loaded?.lastError ?? record.lastError ?? null,
    publicRoutes: {
      http: getPluginPublicHttpRoutes(record.id),
      ws: getPluginPublicWsRoutes(record.id),
    },
  };
}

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
            await import("../../sync/client/device-plugins.js")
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
          const info = readRecordManifest(record, loaded);
          const summary = {
            id: record.id,
            name: record.name,
            version: record.version,
            // A layout or theme plugin never loads now. It shows as off, and
            // its saved state stays for a downgrade.
            enabled: record.state === "enabled" && !info.retired,
            state: shownState(record, loaded, info.retired, () =>
              mayRunInSafeMode(record.id, loader.list()),
            ),
            runsOnServer: linked && info.desktopMode === "server",
            engine: info.engine,
            contributes: info.contributes,
            icon: info.icon,
            dependencies: info.dependencies,
            optionalDependencies: info.optionalDependencies,
            docs: info.docs,
            videoId: info.videoId,
            repository: info.repository,
            ...describePluginFrontend(loaded),
            // Says why it can't run, so its places point to an update.
            ...((!loaded || loaded.state === "blocked") &&
            record.source !== "builtin" &&
            needsPluginUpdate(info.engine, getLocalVersion(), info.retired)
              ? { needsUpdate: true }
              : {}),
          };

          if (!canManage) {
            // The shell checks this declaration before opening the person's
            // WebAuthn prompt. The ceremony endpoint still checks the session.
            return info.capabilities.includes("auth:provide")
              ? { ...summary, capabilities: ["auth:provide"] }
              : summary;
          }
          return {
            ...summary,
            ...describeForAdmin(record, loaded, info),
            managedByServer:
              linked && (await isManagedByLinkedServer(record.id)),
            offOnThisDevice: linked && deviceOff.has(record.id),
            grantedCapabilities: grantsByPlugin.get(record.id) ?? [],
          };
        }),
      );

      res.json(withPhoneEntries(req.get("User-Agent"), plugins));
    } catch (error) {
      databaseLogger.error("Failed to list plugins", error, {
        operation: "plugin_list",
      });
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
        const { currentMemoryReport } = await import("../sandbox/memory.js");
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
        const { getLocalVersion } = await import("../../utils/app-version.js");
        const { fetchLatestRelease, UpdateCheckError, updateStatus } =
          await import("../../updates/latest-release.js");
        const { getCoreChannel } =
          await import("../../updates/update-channel.js");
        const { pluginsBlockedOn } = await import("../update-impact.js");
        const local = getLocalVersion();
        let latest = null;
        if (local) {
          // Offline or rate limited: no newer release is known, not an error.
          try {
            latest = await fetchLatestRelease(await getCoreChannel(local));
          } catch (error) {
            if (!(error instanceof UpdateCheckError)) {
              databaseLogger.warn(
                "Could not look up the newest Termix release",
                {
                  operation: "plugin_update_check",
                  error: getErrorMessage(error),
                },
              );
            }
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
